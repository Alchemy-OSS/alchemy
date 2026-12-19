import { type ApiRoute, route } from "./openapi-route";
import { ValueStockResponseSchema } from "./value-tier";

/**
 * Issue #99: the Value tier's live stock
 * (`apps/server/src/routes/catalog.ts`). Listed before `V7_ROUTES`, which
 * stay last in `API_ROUTES` (`openapi.ts`, at its size cap).
 */
export const VALUE_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "public",
		method: "GET",
		path: "/api/catalog/value",
		response: ValueStockResponseSchema,
		since: "v7",
		summary:
			"Value offers and whether each is in stock in each open region right now",
		tag: "Catalog",
	}),
];
