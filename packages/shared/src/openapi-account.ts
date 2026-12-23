import { AccountPreferencesInputSchema } from "./account-preferences";
import { AccountDtoSchema } from "./api";
import { type ApiRoute, route } from "./openapi-route";

/** The caller's own account (`apps/server/src/routes/account.ts`). */
export const ACCOUNT_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "user",
		method: "GET",
		path: "/api/account",
		response: AccountDtoSchema,
		since: "v4",
		summary: "The caller's account",
		tag: "Account",
	}),
	route({
		auth: "session",
		body: AccountPreferencesInputSchema,
		method: "PATCH",
		path: "/api/account",
		response: AccountDtoSchema,
		since: "v7",
		summary: "Set the time zone the account sees times in (null = automatic)",
		tag: "Account",
	}),
];
