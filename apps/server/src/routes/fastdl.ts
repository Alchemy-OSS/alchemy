import { SetFastDlInputSchema } from "@alchemy/shared/fastdl";
import { Hono } from "hono";

import { serviceUnavailable, tooManyRequests } from "../lib/errors";
import { TokenBucketLimiter } from "../lib/rate-limit";
import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/** Runs asked for by hand, per server: six at once, then one a minute. */
const MANUAL_RUNS = { capacity: 6, refillPerSecond: 1 / 60 };

/**
 * FastDL of a Source game server (issue #81). Permission `settings`.
 * Mounted only when the feature is released. The answers never wait for
 * the copying: it runs on the server and the state is read again.
 */
export function createFastDlRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));
	const runs = new TokenBucketLimiter(MANUAL_RUNS);
	const fastDl = () => {
		if (!deps.fastDl) {
			throw serviceUnavailable("FastDL is not available");
		}
		return deps.fastDl;
	};
	const takeRun = (serverId: string) => {
		const wait = runs.take(serverId);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
	};

	app.get("/:id/fastdl", async (c) => {
		const { server } = await serverFor(c, "settings");
		return c.json(await fastDl().view(server));
	});

	app.put("/:id/fastdl", async (c) => {
		const { server, serverId } = await serverFor(c, "settings");
		const { enabled } = await readJson(c, SetFastDlInputSchema);
		if (enabled) {
			takeRun(serverId);
		}
		if (await fastDl().setEnabled(server, enabled)) {
			await logActivity({
				message: enabled
					? "FastDL turned on"
					: "FastDL turned off: the public copies of the files are removed",
				serverId,
				type: enabled ? "fastdl.enabled" : "fastdl.disabled",
				userId: c.var.user.id,
			});
		}
		return c.json(await fastDl().view(server));
	});

	app.post("/:id/fastdl/sync", async (c) => {
		const { server, serverId } = await serverFor(c, "settings");
		takeRun(serverId);
		await fastDl().syncNow(server);
		return c.json(await fastDl().view(server));
	});

	return app;
}
