import type { CrashIncidentsResponse } from "@alchemy/shared/crashes";
import { Effect } from "effect";
import { Hono } from "hono";

import { attempt } from "../effect/errors";
import {
	assertServerRoutes,
	CurrentServer,
	effectRoutes,
	HonoContext,
} from "../effect/hono";
import { listCrashIncidents } from "../services/crash-incidents";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/**
 * v7 P1: crash incidents of a server (newest first). Permission
 * `console.read`. As an Effect.
 */
export function createCrashRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	app.get(
		"/:id/crashes",
		routes.server(
			"console.read",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { serverId } = yield* CurrentServer;
				const body: CrashIncidentsResponse = {
					incidents: yield* attempt(() => listCrashIncidents(serverId)),
				};
				return c.json(body);
			})
		)
	);

	assertServerRoutes(app);
	return app;
}
