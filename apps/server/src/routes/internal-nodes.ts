import { createHash, timingSafeEqual } from "node:crypto";

import {
	NODE_IDEMPOTENCY_HEADER,
	NodeIdempotencyKeySchema,
	NodeListQuerySchema,
	NodePatchSchema,
	NodeRequestSchema,
} from "@alchemy/shared/nodes";
import { Hono, type MiddlewareHandler } from "hono";

import { clientIp, rateLimitKey } from "../lib/client-ip";
import { badRequest, tooManyRequests } from "../lib/errors";
import { readJson, readQuery } from "../lib/validate";
import { nodeView } from "../nodes/node-service";
import type { AppDeps } from "../types";

/** Base path of the internal node API. */
export const INTERNAL_NODES_PATH = "/internal/nodes/v1";

const BEARER = /^Bearer\s+(.+)$/i;

interface NodeEnv {
	Variables: { service: string };
}

/**
 * The service whose key this is (`NODE_API_KEYS` holds sha256 hashes),
 * compared in constant time against every configured hash.
 */
export function serviceForKey(
	presented: string | undefined,
	keys: ReadonlyMap<string, string>
): string | null {
	if (!presented) {
		return null;
	}
	const digest = createHash("sha256").update(presented, "utf8").digest();
	let match: string | null = null;
	for (const [service, hex] of keys) {
		if (timingSafeEqual(digest, Buffer.from(hex, "hex"))) {
			match = service;
		}
	}
	return match;
}

/**
 * The internal node API another service (Ryu) calls to get compute nodes:
 * request, read, list, stop, start, change the workload image and
 * release, each with `Authorization: Bearer <key>` of a `NODE_API_KEYS`
 * service. A caller only ever sees its own nodes. While starts are paused
 * (`SERVER_STARTS_PAUSED=1`) request, start and image change answer 503
 * `starts_paused`; reads, stop and release keep working. Not mounted
 * unless the node API and a node provider are configured.
 */
export function createInternalNodeRoutes(
	deps: Pick<AppDeps, "config" | "limits" | "nodes">
) {
	const app = new Hono();
	const { nodes } = deps;
	const api = deps.config.nodeApi;
	if (!(nodes && api)) {
		return app;
	}
	const auth: MiddlewareHandler<NodeEnv> = async (c, next) => {
		const ip = clientIp(c);
		const blocked = ip ? deps.limits.authFailures.peek(rateLimitKey(ip)) : 0;
		if (blocked > 0) {
			throw tooManyRequests(blocked);
		}
		const key = BEARER.exec(c.req.header("authorization") ?? "")?.[1]?.trim();
		const service = serviceForKey(key, api.keys);
		if (!service) {
			if (ip) {
				deps.limits.authFailures.take(rateLimitKey(ip));
			}
			return c.json(
				{ error: { code: "unauthorized", message: "Invalid node API key" } },
				401
			);
		}
		c.set("service", service);
		await next();
	};
	const routes = new Hono<NodeEnv>();
	routes.use("*", auth);
	routes.post("/nodes", async (c) => {
		const key = NodeIdempotencyKeySchema.safeParse(
			c.req.header(NODE_IDEMPOTENCY_HEADER)?.trim()
		);
		if (!key.success) {
			throw badRequest(
				`${NODE_IDEMPOTENCY_HEADER} header required (8 to 128 of A-Z a-z 0-9 _ . : -)`
			);
		}
		const body = await readJson(c, NodeRequestSchema);
		const { created, node } = await nodes.request(
			c.get("service"),
			key.data,
			body
		);
		return c.json({ node: nodeView(node) }, created ? 201 : 200);
	});
	routes.get("/nodes", async (c) => {
		const { accountId } = readQuery(c, NodeListQuerySchema);
		const list = await nodes.list(c.get("service"), accountId);
		return c.json({ nodes: list.map(nodeView) });
	});
	routes.get("/nodes/:id", async (c) =>
		c.json({
			node: nodeView(await nodes.get(c.get("service"), c.req.param("id"))),
		})
	);
	routes.patch("/nodes/:id", async (c) => {
		const patch = await readJson(c, NodePatchSchema);
		return c.json({
			node: nodeView(
				await nodes.patch(c.get("service"), c.req.param("id"), patch)
			),
		});
	});
	routes.post("/nodes/:id/stop", async (c) =>
		c.json(
			{
				node: nodeView(await nodes.stop(c.get("service"), c.req.param("id"))),
			},
			202
		)
	);
	routes.post("/nodes/:id/start", async (c) =>
		c.json(
			{
				node: nodeView(
					await nodes.start(c.get("service"), c.req.param("id"))
				),
			},
			202
		)
	);
	routes.delete("/nodes/:id", async (c) =>
		c.json(
			{
				node: nodeView(
					await nodes.release(c.get("service"), c.req.param("id"))
				),
			},
			202
		)
	);
	app.route(INTERNAL_NODES_PATH, routes);
	return app;
}
