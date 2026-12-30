import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { mergeVariables } from "@alchemy/db/variables";
import type { Backup } from "@alchemy/shared/protocol";

import { assertNotAdopted } from "../lib/adopted";
import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { sleep } from "../lib/sleep";
import {
	assertRestartAllowed,
	assertStartsAllowed,
	startsSwitchFor,
} from "../lib/starts-paused";
import { stopGameGracefully } from "../provisioner/vm-shutdown";
import { rpcTimeoutFor } from "../tunnel/rpc";
import type { AppDeps } from "../types";
import { listedBackups } from "./listed-backups";
import { assertEulaAccepted } from "./server-rules";

const log = createLogger("game-ops");

/** A safety backup must be ready within this long. */
const SAFETY_BACKUP_TIMEOUT_MS = 30 * 60_000;
const BACKUP_POLL_MS = 15_000;
const RUNNING_STATES = new Set(["running", "starting"]);

type Deps = Pick<AppDeps, "bus" | "hub" | "offsite">;

/**
 * Take a local backup and wait until it is ready (v4: before modpack,
 * version and world changes). Throws 502 `backup_failed` when it fails.
 */
export async function createSafetyBackup(
	deps: Deps,
	serverId: string,
	name: string,
	userId: string | null,
	{
		pollMs = BACKUP_POLL_MS,
		timeoutMs = SAFETY_BACKUP_TIMEOUT_MS,
	}: { pollMs?: number; timeoutMs?: number } = {}
): Promise<Backup> {
	const finished = new Map<string, Backup>();
	const unsubscribe = deps.bus.subscribe(serverId, (message) => {
		if (message.type === "backup" && message.backup.status !== "creating") {
			finished.set(message.backup.id, message.backup);
		}
	});
	try {
		const created = await deps.hub.call(
			serverId,
			"backup.create",
			{ name: name.slice(0, 100) },
			{ timeoutMs: rpcTimeoutFor("backup.create") }
		);
		await deps.offsite.recordCreated(serverId, created, userId, false);
		let current: Backup = created;
		const deadline = Date.now() + timeoutMs;
		let lastPoll = Date.now();
		while (current.status === "creating") {
			if (Date.now() > deadline) {
				throw new ApiHttpError(
					504,
					"backup_failed",
					"The safety backup timed out"
				);
			}
			await sleep(250);
			let listed: Backup[] | null = null;
			if (!finished.has(created.id) && Date.now() - lastPoll >= pollMs) {
				// The last event can be lost, for example when the agent restarts.
				listed = await listedBackups(deps, serverId);
				lastPoll = Date.now();
			}
			current =
				finished.get(created.id) ??
				listed?.find((backup) => backup.id === created.id) ??
				current;
		}
		if (current.status !== "ready") {
			throw new ApiHttpError(
				502,
				"backup_failed",
				`The safety backup failed${current.error ? `: ${current.error}` : ""}; nothing was changed`
			);
		}
		return current;
	} finally {
		unsubscribe();
	}
}

/**
 * The gate of a user change that starts the game ("start": reinstall,
 * modpack install) or restarts it when it runs ("restart": version, world):
 * the game's EULA is accepted (v5 B7) and, while starts are paused, nothing
 * of the change happens (503 `starts_paused`). A "restart" change of a game
 * that is down still applies: it starts nothing.
 */
export function assertGameChange(
	deps: Pick<AppDeps, "config">,
	server: Pick<
		GameServerDoc,
		"complimentary" | "eula" | "gameId" | "powerState"
	>,
	change: "restart" | "start"
): void {
	assertEulaAccepted(server);
	const starts = startsSwitchFor(deps.config, server);
	if (change === "start") {
		assertStartsAllowed(starts);
	} else {
		assertRestartAllowed(starts, server.powerState);
	}
}

/**
 * A reinstall (the reinstall action or a modpack install): never on an
 * adopted server (#89 N4; its agent refuses too), then the start rules.
 */
export function assertReinstallAllowed(
	deps: Pick<AppDeps, "config">,
	server: Parameters<typeof assertGameChange>[1] & { adopted?: unknown }
): void {
	assertNotAdopted(server, "be reinstalled");
	assertGameChange(deps, server, "start");
}

/**
 * Stop the game if it runs; returns whether it was running (to start it
 * again). Starts paused: a running game is not stopped (503 `starts_paused`),
 * because it could not be started again.
 */
export async function stopIfRunning(
	deps: Pick<AppDeps, "hub">,
	server: GameServerDoc
): Promise<boolean> {
	const serverId = server._id.toString();
	const status = await deps.hub.call(
		serverId,
		"status.get",
		{},
		{ timeoutMs: 10_000 }
	);
	if (!RUNNING_STATES.has(status.state)) {
		return false;
	}
	assertStartsAllowed(startsSwitchFor(deps.hub, server));
	const stopped = await stopGameGracefully(
		deps.hub,
		serverId,
		AbortSignal.timeout(3 * 60_000)
	);
	if (!stopped) {
		throw new ApiHttpError(
			409,
			"game_must_be_stopped",
			"The game did not stop in time; stop it and try again"
		);
	}
	return true;
}

/** Start the game again after a change (best effort; errors are reported to panels). */
export async function startAgain(
	deps: Pick<AppDeps, "bus" | "hub">,
	serverId: string
): Promise<void> {
	try {
		await deps.hub.call(serverId, "power.start", {});
	} catch (error) {
		log.warn("restart after change failed", {
			error: errorMessage(error),
			serverId,
		});
		deps.bus.publish(serverId, {
			message: `The change was applied, but the game could not be started: ${errorMessage(error)}`,
			type: "error",
		});
	}
}

/** Merge variables into the server (internal writes: no user validation). */
export async function setServerVariables(
	deps: Pick<AppDeps, "store">,
	server: GameServerDoc,
	variables: Record<string, string>
): Promise<GameServerDoc> {
	const merged = mergeVariables(server.gameId, server.variables, variables);
	return (
		(await deps.store.update(server._id.toString(), {
			$set: { variables: merged },
		})) ?? server
	);
}
