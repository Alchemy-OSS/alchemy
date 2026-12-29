import { SetAccountServerLimitInputSchema } from "@alchemy/shared/account-limits";
import type { Hono } from "hono";

import { readJson } from "../lib/validate";
import {
	accountServerLimit,
	clearAccountServerLimit,
	setAccountServerLimit,
} from "../services/server-limit";
import type { AppDeps, AppEnv } from "../types";

/**
 * The server limit of one account (#108), under
 * `/api/admin/accounts/:userId/server-limit`. For operators signed in only.
 * Mounted behind `operatorsOnly`; the routes are registered without
 * `operatorKey`, so `requiresSession` refuses every API key, and they are
 * not mounted for the platform token (nobody to name in the audit log).
 */
export function mountAccountLimits(
	app: Hono<AppEnv>,
	{ config }: Pick<AppDeps, "config">
) {
	app.get("/accounts/:userId/server-limit", async (c) =>
		c.json(await accountServerLimit(c.req.param("userId"), config))
	);
	app.put("/accounts/:userId/server-limit", async (c) => {
		const userId = c.req.param("userId");
		const input = await readJson(c, SetAccountServerLimitInputSchema);
		await setAccountServerLimit({
			...input,
			operatorId: c.var.user.id,
			userId,
		});
		return c.json(await accountServerLimit(userId, config));
	});
	app.delete("/accounts/:userId/server-limit", async (c) => {
		const userId = c.req.param("userId");
		await clearAccountServerLimit(userId, c.var.user.id);
		return c.json(await accountServerLimit(userId, config));
	});
}
