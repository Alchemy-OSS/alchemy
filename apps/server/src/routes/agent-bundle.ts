import { Hono } from "hono";

import { notFound } from "../lib/errors";
import { AGENT_BUNDLE_ROUTE } from "../services/agent-bundle-host";
import type { AppDeps } from "../types";

/**
 * `GET /agent-bundle/<sha256>.js`: the agent the VMs of complimentary
 * servers download at first boot (their boot script checks the sha256).
 * Public, like any release download: the bundle holds no secret (the VM's
 * token comes in its own user data). 404 for any other name, and when no
 * complimentary provider is configured.
 */
export function createAgentBundleRoutes(deps: Pick<AppDeps, "adminServers">) {
	const app = new Hono();
	app.get(`${AGENT_BUNDLE_ROUTE}/:file`, async (c) => {
		const bytes = await deps.adminServers?.bundle.file(c.req.param("file"));
		if (!bytes) {
			throw notFound("No such agent bundle");
		}
		return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
			"Cache-Control": "public, max-age=31536000, immutable",
			"Content-Type": "text/javascript; charset=utf-8",
		});
	});
	return app;
}
