import { z } from "zod";

import { ADMIN_SERVER_ROUTES } from "./openapi-admin-servers";
import { ADOPTED_SERVER_ROUTES } from "./openapi-adopted-servers";
import { ACCOUNT_LIMIT_ROUTES, PARTNER_ROUTES } from "./openapi-partner";
import { type ApiRoute, route } from "./openapi-route";
import { STAFF_ROUTES } from "./openapi-staff";
import { UNPAID_ACCOUNT_ROUTES } from "./openapi-unpaid-accounts";
import { VALUE_ROUTES } from "./openapi-value";
import {
	PriceWatchAdminSchema,
	PriceWatchSummarySchema,
} from "./price-watch/dto";

/** The answer of a run: the watch's summary afterwards. */
const PriceWatchRunResponseSchema = z.object({
	summary: PriceWatchSummarySchema,
});

/**
 * Operator price watch (`apps/server/src/routes/admin-price-watch.ts`):
 * Hetzner costs against Alchemy's prices, run on demand. Listed before
 * `V7_ROUTES`, which stay last in `API_ROUTES` (`openapi.ts`).
 */
export const PRICE_WATCH_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "operator",
		method: "GET",
		path: "/api/admin/price-watch",
		response: PriceWatchAdminSchema,
		since: "v7",
		summary:
			"Price watch: every item's cost, price and margin, what is paused, FX and notices",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		method: "POST",
		path: "/api/admin/price-watch/run",
		response: PriceWatchRunResponseSchema,
		since: "v7",
		summary: "Run the price watch now",
		tag: "Operator",
	}),
	route({
		auth: "operator",
		method: "POST",
		path: "/api/admin/price-watch/accept",
		response: PriceWatchRunResponseSchema,
		since: "v7",
		summary:
			"Run the price watch now and accept the fetched Hetzner prices past the sanity guard",
		tag: "Operator",
	}),
	// The other operator routes of v7 ride along (`openapi.ts` is at its size cap).
	...ADMIN_SERVER_ROUTES,
	...ADOPTED_SERVER_ROUTES,
	...UNPAID_ACCOUNT_ROUTES,
	...STAFF_ROUTES,
	// Issue #99: the Value stock, a public catalog route.
	...VALUE_ROUTES,
	// #105 and #108: servers sold by a platform, and an account's server limit.
	...PARTNER_ROUTES,
	...ACCOUNT_LIMIT_ROUTES,
];
