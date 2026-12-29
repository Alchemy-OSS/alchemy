import { CreateServerResponseSchema } from "./api";
import {
	WalletChargesQuerySchema,
	WalletChargesResponseSchema,
	WalletDtoSchema,
} from "./credits";
import {
	AutoTopUpDtoSchema,
	AutoTopUpInputSchema,
	CreditCheckoutInputSchema,
	CreditCheckoutResponseSchema,
	CreditPacksResponseSchema,
} from "./credits-top-up";
import {
	FlexCreateInputSchema,
	FlexSettingsInputSchema,
	FlexStatusDtoSchema,
} from "./flex";
import type { ApiRoute } from "./openapi";

/**
 * Credits wallet routes (30 Nov 2026), listed in `API_ROUTES` so the
 * OpenAPI document, the generated MCP tools and the SDK cover them. They
 * take a session, or an owner API key scoped to all servers that holds the
 * `billing` permission; auto top-up is only changed by a signed-in person,
 * who agrees to the charges. Hidden with paying by credits (`release`).
 */
export const WALLET_ROUTES: readonly ApiRoute[] = [
	{
		auth: "user",
		method: "GET",
		path: "/api/wallet",
		release: "credits",
		response: WalletDtoSchema,
		since: "v7",
		summary: "Credits wallet: balance, held and pending credits, state",
		tag: "Wallet",
	},
	{
		auth: "user",
		method: "GET",
		path: "/api/wallet/charges",
		query: WalletChargesQuerySchema,
		release: "credits",
		response: WalletChargesResponseSchema,
		since: "v7",
		summary: "Latest credit charges, newest first",
		tag: "Wallet",
	},
	{
		auth: "user",
		method: "GET",
		path: "/api/wallet/packs",
		release: "credits",
		response: CreditPacksResponseSchema,
		since: "v7",
		summary: "Credit packs on sale, cheapest first",
		tag: "Wallet",
	},
	{
		agent: { purchase: true },
		auth: "user",
		body: CreditCheckoutInputSchema,
		method: "POST",
		path: "/api/wallet/checkout",
		release: "credits",
		response: CreditCheckoutResponseSchema,
		since: "v7",
		summary: "Open the checkout of a credit pack",
		tag: "Wallet",
	},
	{
		auth: "user",
		method: "GET",
		path: "/api/wallet/auto-top-up",
		release: "credits",
		response: AutoTopUpDtoSchema,
		since: "v7",
		summary: "Auto top-up settings and what it charged this month",
		tag: "Wallet",
	},
	{
		auth: "session",
		body: AutoTopUpInputSchema,
		method: "PUT",
		path: "/api/wallet/auto-top-up",
		release: "credits",
		response: AutoTopUpDtoSchema,
		since: "v7",
		summary:
			"Save auto top-up; turning it on needs consent to charge the saved payment method",
		tag: "Wallet",
	},
	// ---- Flex servers (#117): hours paid from credit, sleep when empty ----
	{
		agent: { purchase: true },
		auth: "user",
		body: FlexCreateInputSchema,
		method: "POST",
		path: "/api/flex/servers",
		release: "credits",
		response: CreateServerResponseSchema,
		since: "v7",
		summary:
			"Create a Flex server: its first hour is paid from credit before it starts (402 credits_empty without enough)",
		tag: "Wallet",
	},
	{
		access: "member",
		auth: "user",
		method: "GET",
		path: "/api/servers/{id}/flex",
		release: "credits",
		response: FlexStatusDtoSchema,
		since: "v7",
		summary:
			"Flex card of a server: awake, asleep or waking, hours and charges this month against the cap",
		tag: "Wallet",
	},
	{
		access: "settings",
		auth: "user",
		body: FlexSettingsInputSchema,
		method: "PATCH",
		path: "/api/servers/{id}/flex",
		release: "credits",
		response: FlexStatusDtoSchema,
		since: "v7",
		summary: "Minutes without players before a Flex server sleeps (5 to 120)",
		tag: "Wallet",
	},
];
