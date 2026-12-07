import {
	WalletChargesQuerySchema,
	WalletChargesResponseSchema,
	WalletDtoSchema,
} from "./credits";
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
];
