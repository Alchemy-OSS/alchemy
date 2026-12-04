import {
	currentCatalogPrices,
	type InstalledCatalogPrices,
	installCatalogPrices,
} from "@alchemy/shared/catalog-prices";

import { SERVER_URL } from "@/lib/api-request";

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
		const res = await fetch(`${SERVER_URL}/api/catalog`, {
			next: { revalidate: LIVE_PRICES_REVALIDATE_SECONDS },
			signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
		});
		if (!res.ok) {
			return currentCatalogPrices();
		}
		return installCatalogPrices(await res.json());
	} catch {
		return currentCatalogPrices();
	}
}
