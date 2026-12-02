import { AGENT_BUNDLE_PATH } from "@alchemy/infra/ovh-boot";
import { Hono } from "hono";

import { clientIp, rateLimitKey } from "../lib/client-ip";
import { errorBody } from "../lib/errors";
import { createLogger } from "../lib/logger";
import type { TokenBucketLimiter } from "../lib/rate-limit";
import type { AgentBundleSource } from "../services/agent-bundle";
import { authenticateAgent } from "../tunnel/route";

const log = createLogger("routes.agent-bundle");

export interface AgentBundleRouteDeps {
	/** Same check as the agent tunnel (bearer agent token + `X-Server-Id`). */
	authenticate?: (headers: Headers) => Promise<{ serverId: string } | null>;
	/** Failed agent authentications per client IP (shared with the tunnel). */
	authFailures: TokenBucketLimiter;
	bundle: AgentBundleSource;
}

/**
 * v8 `GET /agent/v1/bundle`: the agent bundle for an OVH VM's first boot.
 * Only mounted while OVH is on. The caller proves it is the VM with the
 * agent token of its deployment, exactly as the tunnel does; failures
 * count against the tunnel's per-IP limit. The VM checks the bytes
 * against the SHA-256 pinned in its first-boot script.
 */
export function createAgentBundleRoutes(deps: AgentBundleRouteDeps) {
	const authenticate = deps.authenticate ?? authenticateAgent;
	const app = new Hono();
	app.get(AGENT_BUNDLE_PATH, async (c) => {
		const ip = clientIp(c);
		const blocked = ip ? deps.authFailures.peek(rateLimitKey(ip)) : 0;
		if (blocked > 0) {
			c.header("Retry-After", String(blocked));
			return c.json(
				errorBody("rate_limited", `Too many failed attempts, retry in ${blocked}s`),
				429
			);
		}
		const auth = await authenticate(c.req.raw.headers);
		if (!auth) {
			if (ip) {
				deps.authFailures.take(rateLimitKey(ip));
			}
			log.warn("rejected agent bundle download", { ip: ip || null });
			return c.json(errorBody("unauthorized", "Invalid agent credentials"), 401);
		}
		const bundle = await deps.bundle.current();
		log.info("agent bundle served", { serverId: auth.serverId });
		c.header("Cache-Control", "no-store");
		c.header("Content-Type", "text/javascript; charset=utf-8");
		return c.body(bundle.bytes);
	});
	return app;
}
