import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	gateOpen,
	type ReleaseFeature,
	type ReleaseGate,
} from "@alchemy/shared/release";
import type { MiddlewareHandler } from "hono";

import type { DatabasesBilling } from "../services/databases-billing";
import type { AppDeps, AppEnv } from "../types";
import { conflict } from "./errors";
import { findApiRoute } from "./route-registry";

/**
 * Trying a finished feature on a real machine before its release (issues
 * #24 and #84). With `PREVIEW_FEATURES=1` the server routes of the features
 * below are mounted while they are hidden, and answer only for a
 * complimentary server (an operator's own, outside billing). For every other
 * server, and for creating one, they still answer 404, and the documents,
 * the SDK and the panel do not name them.
 */
const PREVIEWED: ReadonlySet<ReleaseFeature> = new Set<ReleaseFeature>([
	"custom-images",
	"database-mysql",
	"database-postgres",
	"database-redis",
]);

/** The databases routes serve three engines: one released is enough. */
export const DATABASES_GATE = [
	"database-mysql",
	"database-postgres",
	"database-redis",
] as const satisfies ReleaseGate;

type PreviewDeps = Pick<AppDeps, "config" | "released">;

/** `/api/servers/<id>/...`, the only routes a preview opens. */
const SERVER_PATH = /^\/api\/servers\/([0-9a-f]{24})\//;

/** Whether the routes of a gate are mounted: released, or in preview. */
export function routesMounted(deps: PreviewDeps, gate: ReleaseGate): boolean {
	return (
		gateOpen(gate, deps.released) ||
		(deps.config.previewFeatures === true &&
			gateOpen(gate, (feature) => PREVIEWED.has(feature)))
	);
}

async function isComplimentary(serverId: string): Promise<boolean> {
	const found = await GameServer.exists({
		_id: serverId,
		complimentary: { $ne: null },
	}).exec();
	return found !== null;
}

/** Answers 404 on a hidden route unless it is for a complimentary server. */
export function previewGuard(deps: PreviewDeps): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		if (deps.config.previewFeatures !== true) {
			return await next();
		}
		const { method, path } = c.req;
		// Hono answers HEAD with the GET route.
		const gate = findApiRoute(
			method === "HEAD" ? "GET" : method,
			path
		)?.release;
		if (!gateOpen(gate, deps.released)) {
			const serverId = SERVER_PATH.exec(path)?.[1];
			if (!(serverId && (await isComplimentary(serverId)))) {
				return c.notFound();
			}
		}
		await next();
	};
}

/** Nothing is charged, and only a complimentary server gets a database. */
const PREVIEW_BILLING: DatabasesBilling = {
	connected: true,
	engineOff: () => Promise.resolve(),
	engineOn: async ({ serverId }) => {
		if (!(await isComplimentary(serverId))) {
			throw conflict(
				"Databases are not offered on this platform",
				"addon_unavailable"
			);
		}
	},
};

/** The databases' billing, or the preview's while none is connected. */
export function billingOrPreview(
	config: AppDeps["config"],
	billing: DatabasesBilling
): DatabasesBilling {
	return config.previewFeatures === true && !billing.connected
		? PREVIEW_BILLING
		: billing;
}
