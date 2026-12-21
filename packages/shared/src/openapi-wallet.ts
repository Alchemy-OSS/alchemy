import { CreateServerResponseSchema } from "./api";
import {
	WalletChargesQuerySchema,
	WalletChargesResponseSchema,
	WalletDtoSchema,
} from "./credits";
import {
	FlexCreateInputSchema,
	FlexSettingsInputSchema,
	FlexStatusDtoSchema,
} from "./flex";
import type { ApiRoute } from "./openapi";

/**
 * Credits wallet routes (30 Nov 2026), listed in `API_ROUTES` so the
 * OpenAPI document, the generated MCP tools and the SDK cover them. Both
 * take a session, or an owner API key scoped to all servers that holds the
 * `billing` permission. Hidden with paying by credits (`release`).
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
