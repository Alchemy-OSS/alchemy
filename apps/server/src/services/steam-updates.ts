import type {
	GameServerDoc,
	GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type { PowerState } from "@alchemy/shared/protocol";
import {
	type SteamUpdateNowResponse,
	type SteamUpdateProfile,
	type SteamUpdateSettings,
	type SteamUpdatesDto,
	steamSettingsProblem,
	steamUpdateEnv,
	steamUpdateProfile,
	steamUpdatesDto,
	type UpdateSteamSettingsInput,
} from "@alchemy/shared/steam-updates";

import { assertNotAdopted } from "../lib/adopted";
import { type ApplyConfigDeps, applyRuntimeConfig } from "../lib/apply-config";
import { badRequest, conflict, notFound, paymentRequired } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { assertRestartAllowed } from "../lib/starts-paused";
import type { ServerStore } from "./server-store";

/**
 * Steam game updates (parity gap 23). The settings live on the server
 * document (`steamUpdates`) and reach the game only through its runtime
 * config env (`steamUpdateEnv`, added in `buildRuntimeConfig`).
 */

const log = createLogger("steam-updates");

export const NO_STEAM_CONTROLS = "This game has no Steam update controls";
export const STEAM_UNSUPPORTED_CODE = "steam_updates_unsupported";

/** Game states in which "Update now" restarts the game right away. */
const RESTART_NOW: ReadonlySet<PowerState> = new Set(["running", "starting"]);

export interface SteamUpdateDeps extends ApplyConfigDeps {
	store: Pick<ServerStore, "update">;
}

type SteamServer = Pick<
	GameServerFields,
	"desiredState" | "gameId" | "powerState" | "suspendedAt"
> &
	Partial<Pick<GameServerFields, "adopted" | "steamUpdates">>;

/** The game's profile; 409 `steam_updates_unsupported` for other games. */
export function steamProfileFor(
	server: Pick<GameServerFields, "gameId">
): SteamUpdateProfile {
	const profile = steamUpdateProfile(server.gameId);
	if (!profile) {
		throw conflict(NO_STEAM_CONTROLS, STEAM_UNSUPPORTED_CODE);
	}
	return profile;
}

/** `GET /api/servers/:id/steam-updates`. */
export function steamUpdatesFor(server: SteamServer): SteamUpdatesDto {
	return steamUpdatesDto(steamProfileFor(server), server.steamUpdates);
}

/**
 * Settings are stored field by field (`steamUpdates.<field>`) so a change
 * never overwrites a concurrent "Update now" or settle. The first write
 * turns the absent or null field into an object.
 */
async function ensureSettingsObject(
	deps: Pick<SteamUpdateDeps, "store">,
	server: GameServerDoc
): Promise<void> {
	if (server.steamUpdates) {
		return;
	}
	await deps.store.update(
		server._id.toString(),
		{ $set: { steamUpdates: {} } },
		{ steamUpdates: null }
	);
}

async function setSettingsFields(
	deps: Pick<SteamUpdateDeps, "store">,
	server: GameServerDoc,
	fields: Partial<SteamUpdateSettings>
): Promise<GameServerDoc> {
	await ensureSettingsObject(deps, server);
	const set: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(fields)) {
		set[`steamUpdates.${key}`] = value;
	}
	const updated = await deps.store.update(server._id.toString(), {
		$set: set,
	});
	if (!updated) {
		throw notFound("Server not found");
	}
	return updated;
}

/** Adopted servers are refused: their machine updates the game itself. */
function assertCanChange(server: SteamServer): void {
	assertNotAdopted(server, "change Steam updates");
	if (server.desiredState === "deleted") {
		throw conflict(
			"This server is being deleted; retry the deletion instead",
			"invalid_state"
		);
	}
}

/**
 * `PATCH /api/servers/:id/steam-updates`: auto update on start and the
 * beta branch. Takes effect on the next start (the agent gets the new
 * config now, without a restart).
 */
export async function changeSteamSettings(
	deps: SteamUpdateDeps,
	server: GameServerDoc,
	input: UpdateSteamSettingsInput
): Promise<SteamUpdatesDto> {
	const profile = steamProfileFor(server);
	assertCanChange(server);
	const problem = steamSettingsProblem(profile, input);
	if (problem) {
		throw badRequest(problem);
	}
	const fields: Partial<SteamUpdateSettings> = {};
	if (input.autoUpdate !== undefined) {
		fields.autoUpdate = input.autoUpdate;
	}
	if (input.branch !== undefined) {
		fields.branch = input.branch;
	}
	const updated = await setSettingsFields(deps, server, fields);
	await applyRuntimeConfig(deps, updated, { restart: false });
	return steamUpdatesDto(profile, updated.steamUpdates);
}

/**
 * "Update now": the next start updates the game (and checks its files when
 * the image can). A running game restarts at once; otherwise the update
 * waits for the next start or wake.
 */
export async function requestSteamUpdate(
	deps: SteamUpdateDeps,
	server: GameServerDoc,
	now: Date = new Date()
): Promise<SteamUpdateNowResponse> {
	const profile = steamProfileFor(server);
	assertCanChange(server);
	if (server.suspendedAt) {
		throw paymentRequired(
			"This server is suspended until the subscription is paid"
		);
	}
	// Starts paused: "Update now" restarts a running game, so it is refused
	// before the request is saved. A game that is down takes the update at
	// its next start.
	assertRestartAllowed(deps.config, server.powerState);
	const updated = await setSettingsFields(deps, server, {
		updateRequestedAt: now,
	});
	const restartNow =
		server.powerState !== null && RESTART_NOW.has(server.powerState);
	const applied = await applyRuntimeConfig(deps, updated, {
		restart: restartNow,
	});
	return {
		restarting: applied && restartNow,
		validates: profile.validate !== "none",
	};
}

/** The schedule step "Update game"; returns the run log line. */
export async function steamUpdateStep(
	deps: SteamUpdateDeps | undefined,
	server: GameServerDoc,
	now: Date = new Date()
): Promise<string> {
	if (!deps) {
		throw new Error("Game updates are not available here");
	}
	const { restarting } = await requestSteamUpdate(deps, server, now);
	return restarting
		? "restarting the game to update it"
		: "the game updates the next time it starts";
}

/** The tunnel hooks' deps as {@link SteamUpdateDeps}. */
export function steamDepsFromHooks(deps: {
	bus: SteamUpdateDeps["bus"];
	getHub: () => SteamUpdateDeps["hub"];
	secret?: string | null;
	store: SteamUpdateDeps["store"];
}): SteamUpdateDeps {
	return {
		bus: deps.bus,
		config: { runtimeSecret: deps.secret ?? "" },
		hub: deps.getHub(),
		store: deps.store,
	};
}

/** The env the image gets for these settings, as a stable string. */
function envKey(gameId: string, settings: SteamUpdateSettings | null): string {
	return JSON.stringify(
		Object.entries(steamUpdateEnv(gameId, settings)).sort()
	);
}

/**
 * Called on every game state event with the server as it was before the
 * event. When the game reaches "running" from another state while an
 * update was requested, that start ran the update: clear the request (only
 * if no newer one came in) and give the agent the config without the
 * one-time env, so later starts skip the file check again.
 */
export async function settleSteamUpdate(
	deps: SteamUpdateDeps,
	server: GameServerDoc,
	state: PowerState
): Promise<void> {
	const requested = server.steamUpdates?.updateRequestedAt;
	if (state !== "running" || server.powerState === "running" || !requested) {
		return;
	}
	try {
		const updated = await deps.store.update(
			server._id.toString(),
			{ $set: { "steamUpdates.updateRequestedAt": null } },
			{ "steamUpdates.updateRequestedAt": requested }
		);
		if (!updated) {
			return;
		}
		const before = envKey(server.gameId, server.steamUpdates ?? null);
		const after = envKey(updated.gameId, updated.steamUpdates ?? null);
		if (before !== after) {
			await applyRuntimeConfig(deps, updated, { restart: false });
		}
	} catch (error) {
		log.warn("failed to settle a Steam update", {
			error: errorMessage(error),
			serverId: server._id.toString(),
		});
	}
}
