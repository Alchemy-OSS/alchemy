import { FleetRedeployInputSchema } from "@alchemy/shared/fleet";
import {
	ResetStaffInputSchema,
	resetStaffAction,
} from "@alchemy/shared/staff-sign-in";
import type { Context, Hono, MiddlewareHandler } from "hono";

import { readJson } from "../lib/validate";
import {
	listStaff,
	resetStaffMember,
	staffToReset,
} from "../services/staff-admin";
import type { AppDeps, AppEnv } from "../types";

const READ_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);
const REDEPLOY = /\/fleet\/redeploy\/?$/;
/** Asks every time, in its own handler. */
const RESET = /\/staff\/[^/]+\/reset-two-step\/?$/;

async function isCritical(c: Context<AppEnv>): Promise<boolean> {
	const { method, path } = c.req;
	if (READ_METHODS.has(method) || RESET.test(path)) {
		return false;
	}
	// A dry run only counts the servers a redeploy would touch.
	return !(
		REDEPLOY.test(path) &&
		(await readJson(c, FleetRedeployInputSchema)).dryRun
	);
}

/**
 * How an admin signed in, for all of `/api/admin/*` (#119): with an
 * authenticator or a passkey, and confirmed again for anything that changes
 * something. A new route is behind it without doing anything.
 */
export function staffGate(deps: AppDeps): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		if (await isCritical(c)) {
			await deps.staffSignIn.assertCritical(
				c.var,
				`${c.req.method} ${c.req.path}`
			);
		} else {
			await deps.staffSignIn.assertAdmin(c.var);
		}
		await next();
	};
}

/**
 * The admins and how they sign in, under `/api/admin/staff`, and the reset
 * for one who lost their device. Sessions only, like the other operator
 * routes without `operatorKey`.
 */
export function mountStaff(app: Hono<AppEnv>, deps: AppDeps) {
	const { adminEmails } = deps.config;
	app.get("/staff", async (c) =>
		c.json(await listStaff(adminEmails, c.var.user.id))
	);
	app.post("/staff/:userId/reset-two-step", async (c) => {
		const { reason } = await readJson(c, ResetStaffInputSchema);
		const callerId = c.var.user.id;
		const target = await staffToReset(
			adminEmails,
			callerId,
			c.req.param("userId")
		);
		// Last, so a refused request does not use up the confirmation.
		await deps.staffSignIn.assertAction(c.var, resetStaffAction(target.id));
		await resetStaffMember(deps, { byUserId: callerId, reason, target });
		return c.json({ ok: true });
	});
}
