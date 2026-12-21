import {
	FlexCreateInputSchema,
	FlexSettingsInputSchema,
} from "@alchemy/shared/flex";
import { Hono } from "hono";

import { ApiHttpError, conflict } from "../lib/errors";
import { readJson } from "../lib/validate";
import { readIdempotencyKey } from "../routes/server-create-guard";
import { assertAccountScope, satisfies, serverFor } from "../services/access";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";
import { createFlexServer } from "./create";
import { flexOf } from "./ledger";

const unavailable = (): ApiHttpError =>
	new ApiHttpError(
		503,
		"flex_unavailable",
		"Flex servers are not available on this API"
	);

/**
 * Flex plan routes (issue #117), mounted with the credits wallet: create a
 * Flex server (its first hour paid from credit before anything is placed),
 * read its Flex card, set its idle minutes.
 */
export function createFlexRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();

	app.post("/api/flex/servers", requireUser(deps), async (c) => {
		const { flex, store } = deps;
		if (!flex) {
			throw unavailable();
		}
		// #89 N2: a key scoped to some servers never creates one.
		assertAccountScope(c.var.principal?.scope, "create servers");
		const idempotencyKey = readIdempotencyKey(c.req.header("Idempotency-Key"));
		const input = await readJson(c, FlexCreateInputSchema);
		const { created, server } = await createFlexServer(deps, {
			idempotencyKey,
			input,
			userId: c.var.user.id,
		});
		return c.json(
			{ checkoutUrl: null, server: store.toDto(server) },
			created ? 201 : 200
		);
	});

	app.get("/api/servers/:id/flex", requireUser(deps), async (c) => {
		// Access first, so a stranger still gets 404 and a caller with access 503.
		const { access, server } = await serverFor(c, null);
		const { flex } = deps;
		if (!flex) {
			throw unavailable();
		}
		const status = await flex.status(server);
		// The owner's credit balance is theirs: members see it with `billing` only.
		return c.json(
			satisfies(access, "billing") ? status : { ...status, creditCents: null }
		);
	});

	app.patch("/api/servers/:id/flex", requireUser(deps), async (c) => {
		const { server } = await serverFor(c, "settings");
		const { flex, store } = deps;
		if (!flex) {
			throw unavailable();
		}
		if (!flexOf(server)) {
			throw conflict("This server is not a Flex server", "invalid_state");
		}
		const { idleMinutes } = await readJson(c, FlexSettingsInputSchema);
		const updated = await store.update(server._id.toString(), {
			$set: {
				"autoHibernate.enabled": true,
				"autoHibernate.idleMinutes": idleMinutes,
			},
		});
		return c.json(await flex.status(updated ?? server));
	});

	return app;
}
