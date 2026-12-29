import { AccountPreferencesInputSchema } from "./account-preferences";
import {
	AccountWebhookDeliveriesResponseSchema,
	AccountWebhookInputSchema,
	AccountWebhookResponseSchema,
	AccountWebhookTestResponseSchema,
	RotateAccountWebhookSecretResponseSchema,
	SetAccountWebhookResponseSchema,
} from "./account-webhook";
import { AccountDtoSchema } from "./api";
import { type ApiRoute, Ok, route } from "./openapi-route";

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
	route({
		auth: "session",
		method: "GET",
		path: "/api/account/webhook",
		response: AccountWebhookResponseSchema,
		since: "v7",
		summary: "The account webhook (null when none is set)",
		tag: "Account",
	}),
	route({
		auth: "session",
		body: AccountWebhookInputSchema,
		method: "PUT",
		path: "/api/account/webhook",
		response: SetAccountWebhookResponseSchema,
		since: "v7",
		summary: "Set the account webhook or change its URL",
		tag: "Account",
	}),
	route({
		auth: "session",
		method: "DELETE",
		path: "/api/account/webhook",
		response: Ok,
		since: "v7",
		summary: "Remove the account webhook",
		tag: "Account",
	}),
	route({
		auth: "session",
		method: "POST",
		path: "/api/account/webhook/rotate-secret",
		response: RotateAccountWebhookSecretResponseSchema,
		since: "v7",
		summary: "Replace the signing secret of the account webhook",
		tag: "Account",
	}),
	route({
		auth: "session",
		method: "POST",
		path: "/api/account/webhook/test",
		response: AccountWebhookTestResponseSchema,
		since: "v7",
		summary: "Send a signed test event to the account webhook",
		tag: "Account",
	}),
	route({
		auth: "session",
		method: "GET",
		path: "/api/account/webhook/deliveries",
		response: AccountWebhookDeliveriesResponseSchema,
		since: "v7",
		summary: "Recent deliveries of the account webhook, newest first",
		tag: "Account",
	}),
];
