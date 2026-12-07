import { buildOpenApiDocument } from "@alchemy/shared/openapi";
import { PUBLISHED_API_ROUTES } from "@alchemy/shared/openapi-published";
import { Effect } from "effect";
import { Hono } from "hono";

import type { AppConfig } from "../config";
import { HonoContext } from "../effect/hono";
import type { AppEnv } from "../types";

/** OpenAPI document version (bumped with the contract). */
export const API_DOCUMENT_VERSION = "4.0.0";

/**
 * `GET /api/openapi.json` (v4 F3, public): built once from the route
 * registry, as an Effect. It needs no app service and cannot fail, so it
 * runs synchronously here instead of on the app runtime (the factory only
 * gets the config, as before).
 */
export function createOpenApiRoutes(config: Pick<AppConfig, "publicApiUrl">) {
	const document = buildOpenApiDocument(PUBLISHED_API_ROUTES, {
		serverUrl: config.publicApiUrl,
		version: API_DOCUMENT_VERSION,
	});
	const body = JSON.stringify(document);
	const handler = Effect.gen(function* () {
		const c = yield* HonoContext;
		c.header("Cache-Control", "public, max-age=3600");
		c.header("Content-Type", "application/json; charset=utf-8");
		return c.body(body);
	});
	const app = new Hono<AppEnv>();
	app.get("/api/openapi.json", (c) =>
		Effect.runSync(Effect.provideService(handler, HonoContext, c))
	);
	return app;
}
