import {
	PUBLIC_STATUS_REQUESTS_PER_MINUTE,
	PUBLIC_WAKE_REQUESTS_PER_HOUR,
	PublicWakeInputSchema,
	type PublicWakeResponse,
} from "@alchemy/shared/public-status";
import { TURNSTILE_ACTIONS } from "@alchemy/shared/turnstile";
import { type Context, Hono } from "hono";

import { clientIp, rateLimitKey } from "../lib/client-ip";
import { ApiHttpError, tooManyRequests } from "../lib/errors";
import { TokenBucketLimiter } from "../lib/rate-limit";
import { assertStartsAllowed, startsSwitchFor } from "../lib/starts-paused";
import { readJson } from "../lib/validate";
import { serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import { queueWake } from "../services/power";
import { requireUser } from "../services/session";
import {
	createWakeLink,
	removeWakeLink,
	serverOfWakeLink,
	wakeLinkOf,
	wakeLinkStatus,
} from "../services/wake-links";
import type { AppDeps, AppEnv } from "../types";

const HOUR_SECONDS = 3600;

/** The wake link in a server's settings (#49, `@alchemy/shared/wake-link`). */
export function createWakeLinkRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/wake-link", async (c) => {
		const { server } = await serverFor(c, "settings");
		return c.json(await wakeLinkOf(deps, server));
	});

	app.post("/:id/wake-link", async (c) => {
		const { server, serverId } = await serverFor(c, "settings");
		const body = await createWakeLink(deps, server);
		// The link itself is a key: never in the activity log.
		await logActivity({
			message: "New wake link created",
			serverId,
			type: "wake_link.created",
			userId: c.var.user.id,
		});
		return c.json(body);
	});

	app.delete("/:id/wake-link", async (c) => {
		const { server, serverId } = await serverFor(c, "settings");
		if (await removeWakeLink(server)) {
			await logActivity({
				message: "Wake link turned off",
				serverId,
				type: "wake_link.removed",
				userId: c.var.user.id,
			});
		}
		return c.json(await wakeLinkOf(deps, server));
	});

	return app;
}

/** What a visitor with the link can do: look, and wake. No sign-in. */
export function createPublicWakeLinkRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const reads = new TokenBucketLimiter({
		capacity: PUBLIC_STATUS_REQUESTS_PER_MINUTE,
		refillPerSecond: PUBLIC_STATUS_REQUESTS_PER_MINUTE / 60,
	});
	const wakes = new TokenBucketLimiter({
		capacity: PUBLIC_WAKE_REQUESTS_PER_HOUR,
		refillPerSecond: PUBLIC_WAKE_REQUESTS_PER_HOUR / HOUR_SECONDS,
	});
	const limit = (c: Context, limiter: TokenBucketLimiter): string => {
		const ip = clientIp(c) || "unknown";
		const wait = limiter.take(rateLimitKey(ip));
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		return ip;
	};

	app.get("/api/public/wake/:token", async (c) => {
		limit(c, reads);
		const server = await serverOfWakeLink(c.req.param("token"));
		c.header("Cache-Control", "no-store");
		return c.json(wakeLinkStatus(deps, server));
	});

	app.post("/api/public/wake/:token", async (c) => {
		const ip = limit(c, wakes);
		const input = await readJson(c, PublicWakeInputSchema);
		await deps.turnstile.assert(
			input.turnstileToken,
			TURNSTILE_ACTIONS.publicWake,
			ip
		);
		const server = await serverOfWakeLink(c.req.param("token"));
		// Starts paused: 503, not one of the 200 answers below.
		assertStartsAllowed(startsSwitchFor(deps.config, server));
		const answer = (status: PublicWakeResponse["status"], message: string) =>
			c.json({ message, status } satisfies PublicWakeResponse);
		if (
			server.status === "waking" ||
			(await deps.queue.hasPendingJob(server._id.toString(), ["wake"]))
		) {
			return answer("already_waking", "The server is already waking up");
		}
		if (server.status !== "hibernated") {
			return answer("running", "The server is not asleep");
		}
		if (!wakeLinkStatus(deps, server).wake.available) {
			return answer("rejected", "The server cannot be woken now");
		}
		const wait = deps.limits.wake.take(server._id.toString());
		if (wait > 0) {
			return answer("rate_limited", `Try again in ${wait}s`);
		}
		try {
			await queueWake(deps, server, null, {
				message: "Woken with the wake link",
				metadata: { remote: ip },
				source: "public",
				type: "server.public_wake",
			});
		} catch (error) {
			// Billing details are for the owner, not for whoever has the link.
			if (error instanceof ApiHttpError) {
				return answer("rejected", "The server cannot be woken now");
			}
			throw error;
		}
		return answer("queued", "Waking up: this takes about a minute");
	});

	return app;
}
