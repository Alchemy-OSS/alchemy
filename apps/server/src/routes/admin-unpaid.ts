import { ClearUnpaidAccountInputSchema } from "@alchemy/shared/unpaid-accounts";
import type { Hono } from "hono";

import {
	clearUnpaidAccount,
	listUnpaidAccounts,
} from "../billing/account-unpaid-admin";
import { readJson } from "../lib/validate";
import type { AppEnv } from "../types";

/**
 * Accounts that owe an invoice, under `/api/admin/unpaid-accounts`: list
 * them, and clear the mark of one with a reason. For operators signed in
 * only. Mounted behind `operatorsOnly`; the routes are registered without
 * `operatorKey`, so `requiresSession` refuses every API key, and they are
 * not mounted for the platform token (nobody to name in the audit log).
 */
export function mountUnpaidAccounts(app: Hono<AppEnv>) {
	app.get("/unpaid-accounts", async (c) => c.json(await listUnpaidAccounts()));
	app.post("/unpaid-accounts/:userId/clear", async (c) => {
		const input = await readJson(c, ClearUnpaidAccountInputSchema);
		return c.json(
			await clearUnpaidAccount({
				...input,
				operatorId: c.var.user.id,
				userId: c.req.param("userId"),
			})
		);
	});
}
