import {
	AccountServerLimitDtoSchema,
	SetAccountServerLimitInputSchema,
} from "./account-limits";
import { type ApiRoute, route } from "./openapi-route";
import {
	PartnerCheckoutInputSchema,
	PartnerCheckoutResponseSchema,
	PartnerSubscriptionResponseSchema,
} from "./partner";

const PARTNER_ONLY =
	"Only a platform's own backend may call this, with an operator's partner key";

/** Servers sold to a platform's customers (`apps/server/src/routes/partner.ts`). */
export const PARTNER_ROUTES: readonly ApiRoute[] = [
	route({
		agent: { deny: PARTNER_ONLY },
		auth: "user",
		body: PartnerCheckoutInputSchema,
		idempotencyKey: true,
		method: "POST",
		path: "/api/partner/servers",
		response: PartnerCheckoutResponseSchema,
		since: "v7",
		successStatus: 201,
		summary:
			"Create a paid server for an outside customer and get its checkout (partner key; honours Idempotency-Key)",
		tag: "Servers",
	}),
	route({
		agent: { deny: PARTNER_ONLY },
		auth: "user",
		method: "POST",
		path: "/api/partner/servers/{id}/cancel",
		response: PartnerSubscriptionResponseSchema,
		since: "v7",
		summary:
			"Cancel the subscription of a server the partner key created, at the end of the paid period",
		tag: "Servers",
	}),
	route({
		agent: { deny: PARTNER_ONLY },
		auth: "user",
		method: "POST",
		path: "/api/partner/servers/{id}/resume",
		response: PartnerSubscriptionResponseSchema,
		since: "v7",
		summary:
			"Resume a canceled subscription before the paid period ends (partner key)",
		tag: "Servers",
	}),
];

const LIMIT_PATH = "/api/admin/accounts/{userId}/server-limit";

/**
 * The server limit of one account
 * (`apps/server/src/routes/admin-account-limits.ts`). No `operatorKey`: an
 * API key can call none of them, whatever its scope.
 */
export const ACCOUNT_LIMIT_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "operator",
		method: "GET",
		path: LIMIT_PATH,
		response: AccountServerLimitDtoSchema,
		since: "v7",
		summary: "The server limit of an account",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		body: SetAccountServerLimitInputSchema,
		method: "PUT",
		path: LIMIT_PATH,
		response: AccountServerLimitDtoSchema,
		since: "v7",
		summary: "Raise the server limit of an account, with a reason",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		method: "DELETE",
		path: LIMIT_PATH,
		response: AccountServerLimitDtoSchema,
		since: "v7",
		summary: "Put an account back on the default server limit",
		tag: "Operator",
	}),
];
