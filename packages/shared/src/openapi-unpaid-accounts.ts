import { type ApiRoute, route } from "./openapi-route";
import {
	ClearUnpaidAccountInputSchema,
	ClearUnpaidAccountResponseSchema,
	UnpaidAccountsResponseSchema,
} from "./unpaid-accounts";

/**
 * Accounts that owe an invoice (`apps/server/src/routes/admin-unpaid.ts`).
 * No `operatorKey`: an API key can call neither, whatever its scope.
 */
export const UNPAID_ACCOUNT_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "operator",
		method: "GET",
		path: "/api/admin/unpaid-accounts",
		response: UnpaidAccountsResponseSchema,
		since: "v7",
		summary: "Accounts with an unpaid invoice",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		body: ClearUnpaidAccountInputSchema,
		method: "POST",
		path: "/api/admin/unpaid-accounts/{userId}/clear",
		response: ClearUnpaidAccountResponseSchema,
		since: "v7",
		summary:
			"Clear an account's unpaid mark, with a reason for the audit log, once its invoice can no longer be paid",
		tag: "Operator",
	}),
];
