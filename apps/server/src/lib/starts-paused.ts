import { isAdopted } from "@alchemy/db/adopted";
import type {
	GameRuntimeConfig,
	PowerState,
	RpcMethod,
	RpcParams,
	RpcResult,
} from "@alchemy/shared/protocol";
import {
	STARTS_PAUSED_CODE,
	STARTS_PAUSED_MESSAGE,
} from "@alchemy/shared/starts-paused";

import type { RpcCallOptions, RpcClient } from "../tunnel/rpc";
import { ApiHttpError, serviceUnavailable } from "./errors";

/**
 * The pause switch for starts (`SERVER_STARTS_PAUSED=1`, `AppConfig.startsPaused`).
 *
 * One guard, {@link assertStartsAllowed}, is called by every path that
 * starts a game before it changes anything. Two choke points sit behind
 * the entry guards, so a path nobody listed still cannot start a game:
 * the tunnel refuses the agent RPCs that start a game process
 * ({@link callAgentRpc}) and the job queue holds start jobs
 * (`JobQueue.claimNext`). Stop, kill, hibernate, delete, files and backups
 * are never refused.
 */

/**
 * Whatever carries the switch: `AppConfig`, the job queue, the tunnel hub.
 * Absent means off (test doubles); the three real carriers always set it.
 */
export interface StartsSwitch {
	readonly startsPaused?: boolean;
}

/** The switch while it is off. */
const NOT_PAUSED: StartsSwitch = { startsPaused: false };

/**
 * The switch as it applies to one server. A complimentary server
 * (`POST /api/admin/servers`) is never paused: an operator created it on
 * its own cloud (the Azure credit subscription, the admin Hetzner
 * project), outside the platform fleet and billing the pause guards. Nor
 * is an adopted server (a machine Alchemy did not create).
 */
export const startsSwitchFor = (
	config: StartsSwitch,
	server: { adopted?: unknown; complimentary?: unknown } | null | undefined
): StartsSwitch =>
	server?.complimentary || isAdopted(server) ? NOT_PAUSED : config;

/** The one error of a refused start: 503 `starts_paused`. */
export const startsPausedError = (): ApiHttpError =>
	serviceUnavailable(STARTS_PAUSED_MESSAGE, STARTS_PAUSED_CODE);

/** Whether `error` is {@link startsPausedError}. */
export const isStartsPausedError = (error: unknown): boolean =>
	error instanceof ApiHttpError && error.code === STARTS_PAUSED_CODE;

/** The guard: throws 503 `starts_paused` while the switch is on. */
export function assertStartsAllowed(config: StartsSwitch): void {
	if (config.startsPaused) {
		throw startsPausedError();
	}
}

/** Power states in which the agent holds no game process and starts none. */
const GAME_DOWN: ReadonlySet<PowerState> = new Set(["crashed", "stopped"]);

/** Whether a change that restarts a running game would stop this one. */
export const gameIsUp = (powerState: PowerState | null | undefined): boolean =>
	powerState !== null && powerState !== undefined && !GAME_DOWN.has(powerState);

/**
 * The guard of changes that stop a running game and start it again
 * (restore, version change, settings that need a restart): refused while
 * paused, before the game is stopped. A game that is down stays down, so
 * its change still applies.
 */
export function assertRestartAllowed(
	config: StartsSwitch,
	powerState: PowerState | null | undefined
): void {
	if (config.startsPaused && gameIsUp(powerState)) {
		throw startsPausedError();
	}
}

/** Agent RPCs that always start the game process. */
export const START_RPC_METHODS = [
	"game.reinstall",
	"power.restart",
	"power.start",
] as const satisfies readonly RpcMethod[];

/**
 * Agent RPCs that stop a running game and start it again, and leave a
 * stopped game stopped (`config.apply` only with `restart: true`).
 */
export const RESTART_RPC_METHODS = [
	"backup.restore",
	"config.apply",
] as const satisfies readonly RpcMethod[];

/** How an agent RPC starts a game: always, only a running one, or never (null). */
export function startRpcKind(
	method: RpcMethod,
	params: unknown
): "restart" | "start" | null {
	if ((START_RPC_METHODS as readonly RpcMethod[]).includes(method)) {
		return "start";
	}
	if (method === "backup.restore") {
		return "restart";
	}
	const restarts =
		method === "config.apply" &&
		(params as { restart?: unknown } | null)?.restart === true;
	return restarts ? "restart" : null;
}

/**
 * The runtime config as an agent may receive it. While paused it says so
 * (`startsPaused`, which agents of this version obey: no autostart, no
 * crash restart, no hung-server restart) and `autoStart` is false. Every
 * config an agent gets passes here: the `welcome` and `config.apply`
 * ({@link callAgentRpc}). The key is sent only while paused; an agent
 * whose saved config lacks it waits for the first `welcome` before it
 * autostarts (apps/agent/src/game.ts `init`).
 *
 * An older agent without the field is held back only in part: it
 * autostarts on `desiredRunning ?? autoStart`, so a game its owner last
 * started (`desiredRunning` true, kept on the agent and not in the
 * protocol) still autostarts at the welcome, and it still restarts a
 * crashed or hung game. The tunnel refuses only the start RPCs. The pause
 * is complete only when every agent runs a version with `startsPaused`
 * (docs: self-hosting/operations, "Pausing starts").
 */
export function agentRuntimeConfig<
	C extends Pick<GameRuntimeConfig, "autoStart" | "startsPaused">,
>(config: StartsSwitch, runtime: C, exempt = false): C {
	return config.startsPaused && !exempt
		? { ...runtime, autoStart: false, startsPaused: true }
		: runtime;
}

/**
 * The tunnel choke point: every control plane to agent RPC goes through
 * here. While paused, a start RPC is refused with {@link startsPausedError}
 * and nothing is sent; a restart RPC is sent only when the agent reports
 * the game down (asked with `status.get`); a config is sent paused
 * ({@link agentRuntimeConfig}).
 */
export async function callAgentRpc<M extends RpcMethod>(
	config: StartsSwitch,
	rpc: Pick<RpcClient, "call">,
	method: M,
	params: RpcParams<M>,
	options?: RpcCallOptions
): Promise<RpcResult<M>> {
	const kind = config.startsPaused ? startRpcKind(method, params) : null;
	if (kind === "start") {
		throw startsPausedError();
	}
	if (kind === "restart") {
		const status = await rpc.call("status.get", {}, { timeoutMs: 10_000 });
		assertRestartAllowed(config, status.state);
	}
	const sent =
		method === "config.apply"
			? ({
					...params,
					config: agentRuntimeConfig(
						config,
						(params as RpcParams<"config.apply">).config
					),
				} as RpcParams<M>)
			: params;
	return await rpc.call(method, sent, options);
}
