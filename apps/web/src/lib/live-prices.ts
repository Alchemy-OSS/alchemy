import { CLIENT_CAPABILITIES_QUERY } from "@alchemy/shared/api";
import {
	currentCatalogPrices,
	type InstalledCatalogPrices,
	installCatalogPrices,
} from "@alchemy/shared/catalog-prices";
import {
	type ValueStockResponse,
	ValueStockResponseSchema,
} from "@alchemy/shared/value-tier";

import { CLIENT_CAPABILITIES, SERVER_URL } from "@/lib/api-request";

/**
 * Live prices for server-rendered pages (pricing, home, game pages): the
 * price book and sale pauses of `GET /api/catalog`, installed into the
 * shared plan and add-on tables before the page renders. Pages using it
 * revalidate every {@link LIVE_PRICES_REVALIDATE_SECONDS}. An API that is
 * down or older keeps the prices of the build (the seed) and no pauses.
 */

export const LIVE_PRICES_REVALIDATE_SECONDS = 300;
const CATALOG_TIMEOUT_MS = 5000;

export async function loadLivePrices(): Promise<InstalledCatalogPrices> {
	try {
		// With the client's capabilities, so the catalog keeps every region
		// and plan this build can show (Azure regions, v5 plans).
		const res = await fetch(
			`${SERVER_URL}/api/catalog?${CLIENT_CAPABILITIES_QUERY}=${encodeURIComponent(CLIENT_CAPABILITIES)}`,
			{
				next: { revalidate: LIVE_PRICES_REVALIDATE_SECONDS },
				signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
			}
		);
		if (!res.ok) {
			return currentCatalogPrices();
		}
		return installCatalogPrices(await res.json());
	} catch {
		return currentCatalogPrices();
	}
}

/** No Value on sale: an API that is down, older, or does not sell it. */
const NO_VALUE: ValueStockResponse = { checkedAt: "", offers: [], stock: [] };

/**
 * The Value offers on sale and their stock (issue #99), from
 * `GET /api/catalog/value`, for server-rendered pages. Nothing on sale
 * when the API is down or older, so no Value price shows without one.
 */
export async function loadValueStock(): Promise<ValueStockResponse> {
	try {
		const res = await fetch(`${SERVER_URL}/api/catalog/value`, {
			next: { revalidate: LIVE_PRICES_REVALIDATE_SECONDS },
			signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
		});
		if (!res.ok) {
			return NO_VALUE;
		}
		const parsed = ValueStockResponseSchema.safeParse(await res.json());
		return parsed.success ? parsed.data : NO_VALUE;
	} catch {
		return NO_VALUE;
	}
}
