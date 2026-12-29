import {
	AdoptServerInputSchema,
	MoveAdoptedServerInputSchema,
} from "@alchemy/shared/adopted-servers";
import type { Hono, MiddlewareHandler } from "hono";

import { forbidden } from "../lib/errors";
import { readJson } from "../lib/validate";
import { moveAdoptedServer } from "../services/adopted-move";
import { adoptServer, detachServer } from "../services/adopted-servers";
import type { AppDeps, AppEnv } from "../types";

/**
 * An API key passes only with `adoptServers` in its scope (#109): an
 * operator's other keys, also one for all servers, cannot adopt or detach.
 * Sessions pass.
 */
export const keyAdoptsServers: MiddlewareHandler<AppEnv> = async (c, next) => {
	const { principal } = c.var;
	if (principal?.keyId && !principal.scope?.adoptServers) {
		throw forbidden("This API key cannot adopt or detach servers");
	}
	await next();
};

/**
 * Adopted servers (#55) under `/api/admin/servers`: adopt a machine that
 * already runs a game (the answer holds its agent token, shown once), and
 * detach one. Mounted behind the operator gate and {@link keyAdoptsServers}
 * in `createAdminRoutes`, and not mounted for the platform token. A key
 * detaches only the servers it adopted itself, so a leaked one cannot
 * detach the others. `moved` (a new address or place) takes no keys.
 */
export function mountAdoptedServers(app: Hono<AppEnv>, deps: AppDeps): void {
	app.post("/servers/adopt", async (c) => {
		const input = await readJson(c, AdoptServerInputSchema);
		const keyId = c.var.principal?.keyId ?? null;
		return c.json(await adoptServer(c.var.user, input, keyId), 201);
	});
	app.post("/servers/:serverId/detach", async (c) => {
		const keyId = c.var.principal?.keyId ?? null;
		const serverId = c.req.param("serverId");
		return c.json(await detachServer(deps, c.var.user, serverId, keyId));
	});
	app.post("/servers/:serverId/moved", async (c) => {
		const input = await readJson(c, MoveAdoptedServerInputSchema);
		const serverId = c.req.param("serverId");
		return c.json(await moveAdoptedServer(deps, c.var.user, serverId, input));
	});
}
