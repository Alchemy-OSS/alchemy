import { timingSafeEqual } from "node:crypto";

import {
	EgressStatusSchema,
	FleetRedeployInputSchema,
} from "@alchemy/shared/fleet";
import { gateOpen } from "@alchemy/shared/release";
import { XpromoClickTotalsQuerySchema } from "@alchemy/shared/xpromo";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";

import { clientIp, rateLimitKey } from "../lib/client-ip";
import {
	type ApiHttpError,
	forbidden,
	notFound,
	tooManyRequests,
} from "../lib/errors";
import { createLogger } from "../lib/logger";
import { readJson, readQuery } from "../lib/validate";
import { listPriorityAccounts } from "../services/priority-support";
import { liftQuarantine, quarantineServer } from "../services/quarantine";
import { requireUser } from "../services/session";
import { eraseWaitlistEmail, waitlistOverview } from "../services/waitlist";
import { xpromoClickTotals } from "../services/xpromo";
import type { AppDeps, AppEnv } from "../types";
import { isOperator } from "./account";
import { mountAccountLimits } from "./admin-account-limits";
import { keyAdoptsServers, mountAdoptedServers } from "./admin-adopted";
import { mountPriceWatch } from "./admin-price-watch";
import { keyCreatesServers, mountAdminServers } from "./admin-servers";
import { mountStaff, staffGate } from "./admin-staff";
import { mountUnpaidAccounts } from "./admin-unpaid";

const log = createLogger("admin");
const BEARER = /^Bearer\s+(.+)$/i;
const WaitlistEraseQuerySchema = z.object({
	email: z.string().trim().toLowerCase().min(3).max(254),
});
const FleetQuerySchema = z.object({
	egress: EgressStatusSchema.optional(),
	outdated: z
		.enum(["true", "false"])
		.optional()
		.transform((value) => (value === undefined ? undefined : value === "true")),
	q: z.string().trim().max(100).optional(),
});

function tokenMatches(
	presented: string | undefined,
	expected: string
): boolean {
	if (!presented) {
		return false;
	}
	const a = Buffer.from(presented, "utf8");
	const b = Buffer.from(expected, "utf8");
	const same = a.length === b.length;
	return timingSafeEqual(same ? a : b, b) && same;
}

/** The fleet handlers, shared by the operator session routes and the token routes. */
function mountFleet<E extends AppEnv | { Variables: { operator: string } }>(
	app: Hono<E>,
	deps: AppDeps,
	actor: (c: Context<E>) => string
) {
	const { fleet } = deps;
	app.get("/fleet", async (c) =>
		c.json(await fleet.overview(readQuery(c, FleetQuerySchema)))
	);
	app.post("/fleet/redeploy", async (c) => {
		const input = await readJson(c, FleetRedeployInputSchema);
		return c.json(
			await fleet.redeploy(input, actor(c)),
			input.dryRun ? 200 : 201
		);
	});
	app.post("/fleet/rollouts/:rolloutId/halt", async (c) =>
		c.json(await fleet.halt(c.req.param("rolloutId")))
	);
	app.post("/fleet/rollouts/:rolloutId/resume", async (c) =>
		c.json(await fleet.resume(c.req.param("rolloutId")))
	);
	app.post("/fleet/rollouts/:rolloutId/cancel", async (c) =>
		c.json(await fleet.cancel(c.req.param("rolloutId")))
	);
}

/** Lets only verified ADMIN_EMAILS sessions through; everyone else gets `refuse()`. */
function operatorsOnly(
	deps: AppDeps,
	refuse: () => ApiHttpError
): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		if (!isOperator(deps.config, c.var.user)) {
			throw refuse();
		}
		await next();
	};
}

/**
 * v4 F4 operator routes: `/api/admin/fleet*` for verified ADMIN_EMAILS
 * sessions (404 for everyone else, so the routes are not discoverable).
 * The complimentary server routes (`/api/admin/servers`, `.../options`)
 * answer 403 instead, so a non-admin who opens `/admin/servers` is told
 * why. An operator's API key may call them when its scope has
 * `createServers` ({@link keyCreatesServers}), and adopt and detach when it
 * has `adoptServers` ({@link keyAdoptsServers}); no other route takes keys.
 */
export function createAdminRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));
	const adminOnly = operatorsOnly(deps, () =>
		forbidden("Only Alchemy admins can create complimentary servers")
	);
	app.use("/servers", adminOnly, keyCreatesServers);
	app.use("/servers/options", adminOnly, keyCreatesServers);
	// #55: adopting and detaching answer 403 too.
	const adoptersOnly = operatorsOnly(deps, () =>
		forbidden("Only Alchemy admins can adopt or detach servers")
	);
	app.use("/servers/adopt", adoptersOnly, keyAdoptsServers);
	app.use("/servers/:serverId/detach", adoptersOnly, keyAdoptsServers);
	app.use("*", operatorsOnly(deps, notFound));
	// #119: from here on the caller is an admin; how did they sign in?
	app.use("*", staffGate(deps));
	mountFleet(app, deps, (c) => c.var.user.email || c.var.user.id);
	mountPlatform(app, deps, (c) => c.var.user.email || c.var.user.id);
	mountAdminServers(app, deps);
	mountAdoptedServers(app, deps);
	mountUnpaidAccounts(app);
	mountStaff(app, deps);
	mountAccountLimits(app, deps);
	return app;
}

const QuarantineInputSchema = z.object({
	reason: z.string().trim().max(500).optional(),
});
const SERVER_ID = /^[a-f\d]{24}$/i;

/**
 * v5 operator routes: waitlist (B3/M5), capacity gauge (B5), quarantine
 * (M4); plus the Renown cross-promo click counters.
 */
function mountPlatform<E extends AppEnv | { Variables: { operator: string } }>(
	app: Hono<E>,
	deps: AppDeps,
	actor: (c: Context<E>) => string
) {
	app.get("/waitlist", async (c) => c.json(await waitlistOverview()));
	mountPriceWatch(app, deps, actor);
	app.get("/xpromo/clicks", async (c) => {
		const { days } = readQuery(c, XpromoClickTotalsQuerySchema);
		return c.json(await xpromoClickTotals(days));
	});
	app.get("/capacity", async (c) =>
		c.json(await deps.capacity.gauge({ fresh: c.req.query("fresh") === "1" }))
	);
	// Add-ons wave: accounts whose support requests carry the priority mark.
	// Mounted only once priority support is released (404 until then).
	if (gateOpen("priority-support", deps.released)) {
		app.get("/priority-support", async (c) =>
			c.json(await listPriorityAccounts())
		);
	}
	app.post("/servers/:serverId/quarantine", async (c) => {
		const serverId = c.req.param("serverId");
		if (!SERVER_ID.test(serverId)) {
			throw notFound("Server not found");
		}
		const { reason } = await readJson(c, QuarantineInputSchema);
		const server = await quarantineServer(
			deps,
			serverId,
			actor(c),
			reason ?? null
		);
		return c.json(deps.store.toDto(server));
	});
	app.delete("/servers/:serverId/quarantine", async (c) => {
		const serverId = c.req.param("serverId");
		if (!SERVER_ID.test(serverId)) {
			throw notFound("Server not found");
		}
		const server = await liftQuarantine(deps, serverId, actor(c));
		return c.json(deps.store.toDto(server));
	});
}

/**
 * `/internal/admin/v1/fleet*` with `Authorization: Bearer <ADMIN_TOKEN>`
 * (scripts); not mounted without ADMIN_TOKEN. Failures count toward the
 * per-IP auth failure limit.
 */
export function createInternalAdminRoutes(deps: AppDeps) {
	const app = new Hono<{ Variables: { operator: string } }>();
	const { adminToken } = deps.config;
	if (!adminToken) {
		return app;
	}
	const auth: MiddlewareHandler<{ Variables: { operator: string } }> = async (
		c,
		next
	) => {
		const ip = clientIp(c);
		const blocked = ip ? deps.limits.authFailures.peek(rateLimitKey(ip)) : 0;
		if (blocked > 0) {
			throw tooManyRequests(blocked);
		}
		const token = BEARER.exec(c.req.header("authorization") ?? "")?.[1]?.trim();
		if (!tokenMatches(token, adminToken)) {
			if (ip) {
				deps.limits.authFailures.take(rateLimitKey(ip));
			}
			return c.json(
				{ error: { code: "unauthorized", message: "Invalid admin token" } },
				401
			);
		}
		c.set("operator", "admin-token");
		await next();
	};
	const internal = new Hono<{ Variables: { operator: string } }>();
	internal.use("*", auth);
	mountFleet(internal, deps, (c) => c.get("operator"));
	mountPlatform(internal, deps, (c) => c.get("operator"));
	/**
	 * Waitlist erasure on request (support / privacy requests): every entry
	 * of one email. Operator token only (not part of the public /api).
	 */
	internal.delete("/waitlist", async (c) => {
		const { email } = readQuery(c, WaitlistEraseQuerySchema);
		const deleted = await eraseWaitlistEmail(email);
		log.info("waitlist entries erased", {
			actor: c.get("operator"),
			deleted,
		});
		return c.json({ deleted });
	});
	app.route("/internal/admin/v1", internal);
	return app;
}
