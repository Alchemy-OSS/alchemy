import { AdoptServerInputSchema } from "@alchemy/shared/adopted-servers";
import type { Hono } from "hono";

import { readJson } from "../lib/validate";
import { adoptServer, detachServer } from "../services/adopted-servers";
import type { AppDeps, AppEnv } from "../types";

/**
 * Adopted servers (#55) under `/api/admin/servers`: adopt a machine that
 * already runs a game (the answer holds its agent token, shown once), and
 * detach one. Mounted behind the operator gate of `createAdminRoutes`; the
 * routes are registered without `operatorKey`, so `requiresSession`
 * refuses every API key, and they are not mounted for the platform token.
 */
export function mountAdoptedServers(app: Hono<AppEnv>, deps: AppDeps): void {
	app.post("/servers/adopt", async (c) => {
		const input = await readJson(c, AdoptServerInputSchema);
		return c.json(await adoptServer(c.var.user, input), 201);
	});
	app.post("/servers/:serverId/detach", async (c) =>
		c.json(await detachServer(deps, c.var.user, c.req.param("serverId")))
	);
}
