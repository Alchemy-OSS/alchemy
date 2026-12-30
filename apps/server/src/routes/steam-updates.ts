import { gateOpen } from "@alchemy/shared/release";
import { UpdateSteamSettingsInputSchema } from "@alchemy/shared/steam-updates";
import { Hono } from "hono";

import { routesMounted } from "../lib/preview";
import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { requireUser } from "../services/session";
import {
	changeSteamSettings,
	requestSteamUpdate,
	steamUpdatesFor,
} from "../services/steam-updates";
import type { AppDeps, AppEnv } from "../types";
import { createCustomImageRoutes } from "./custom-image";
import { createFastDlRoutes } from "./fastdl";
import { createWakeLinkRoutes } from "./wake-link";

/**
 * Parity gap 23: Steam game updates. Reading and changing the settings
 * needs `settings`; "Update now" restarts the game, so it needs `power`.
 * Games without Steam update controls answer 409 steam_updates_unsupported.
 * Custom server images, the other source of a game, and FastDL of Source
 * games are mounted here when they are released, and so are wake links.
 */
export function createSteamUpdateRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/steam-updates", async (c) => {
		const { server } = await serverFor(c, "settings");
		return c.json(steamUpdatesFor(server));
	});

	app.patch("/:id/steam-updates", async (c) => {
		const { server, serverId } = await serverFor(c, "settings");
		const input = await readJson(c, UpdateSteamSettingsInputSchema);
		const body = await changeSteamSettings(deps, server, input);
		await logActivity({
			message: "Game update settings changed",
			metadata: { ...input },
			serverId,
			type: "steam_updates.changed",
			userId: c.var.user.id,
		});
		return c.json(body);
	});

	app.post("/:id/steam-updates/update", async (c) => {
		const { server, serverId } = await serverFor(c, "power");
		const body = await requestSteamUpdate(deps, server);
		await logActivity({
			message: body.restarting
				? "Game update started: restarting the server"
				: "Game update requested for the next start",
			serverId,
			type: "steam_updates.requested",
			userId: c.var.user.id,
		});
		return c.json(body);
	});

	if (routesMounted(deps, "custom-images")) {
		app.route("/", createCustomImageRoutes(deps));
	}
	if (gateOpen("fastdl", deps.released)) {
		app.route("/", createFastDlRoutes(deps));
	}
	app.route("/", createWakeLinkRoutes(deps));

	return app;
}
