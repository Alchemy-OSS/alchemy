import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import type { AppDeps } from "../types";
import { createLogger, errorMessage } from "./logger";
import { buildRuntimeConfig } from "./runtime-config";
import { type StartsSwitch, startsSwitchFor } from "./starts-paused";

const log = createLogger("apply-config");

/** What `applyRuntimeConfig` reads (`AppDeps` satisfies it). */
export interface ApplyConfigDeps {
	bus: Pick<AppDeps["bus"], "publish">;
	config: Pick<AppDeps["config"], "runtimeSecret"> & StartsSwitch;
	hub: Pick<AppDeps["hub"], "call" | "featuresOf" | "isConnected">;
}

/**
 * Push the stored config to a connected agent (`config.apply`). `restart`
 * defaults to restarting a running game. Failures are reported to open
 * panels; the change applies on the next start. Returns whether it applied.
 * Starts paused: the config is pushed without the restart (the game could
 * not start again), so a running game keeps running on its old config.
 */
export async function applyRuntimeConfig(
	deps: ApplyConfigDeps,
	server: GameServerDoc,
	options: { restart?: boolean } = {}
): Promise<boolean> {
	const serverId = server._id.toString();
	if (!deps.hub.isConnected(serverId)) {
		return false;
	}
	const restart =
		options.restart ??
		(server.powerState === "running" || server.powerState === "starting");
	const held =
		restart && startsSwitchFor(deps.config, server).startsPaused === true;
	if (held) {
		log.info("starts paused: config applied without the restart", {
			serverId,
		});
	}
	try {
		await deps.hub.call(serverId, "config.apply", {
			config: buildRuntimeConfig(server, {
				features: deps.hub.featuresOf(serverId),
				secret: deps.config.runtimeSecret,
			}),
			restart: restart && !held,
		});
		return true;
	} catch (error) {
		log.warn("config.apply failed", { error: errorMessage(error), serverId });
		deps.bus.publish(serverId, {
			message: `Saved, but the running server could not be updated: ${errorMessage(error)}. Changes apply on next start.`,
			type: "error",
		});
		return false;
	}
}
