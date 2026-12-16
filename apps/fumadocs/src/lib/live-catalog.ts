import {
  CLIENT_CAPABILITIES_QUERY,
  formatClientCapabilities,
} from "@alchemy/shared/api";
import {
  type CatalogPrices,
  CatalogPricesSchema,
} from "@alchemy/shared/catalog-prices";

import { resolveSiteUrls } from "./site";

/**
 * The regions open today and the prices charged today, from the platform's
 * own `GET /api/catalog`. Regions and prices change without a docs release,
 * so a page that names them reads them here instead of from the build.
 */

export const LIVE_CATALOG_REVALIDATE_SECONDS = 300;
const CATALOG_TIMEOUT_MS = 5000;

/** What a catalog answer says; null when it carries no open region. */
export function readLiveCatalog(body: unknown): CatalogPrices | null {
  const parsed = CatalogPricesSchema.safeParse(body);
  return parsed.success && parsed.data.openLocations ? parsed.data : null;
}

/** The live catalog, or null when the API does not answer. */
export async function loadLiveCatalog(): Promise<CatalogPrices | null> {
  const query = `${CLIENT_CAPABILITIES_QUERY}=${encodeURIComponent(formatClientCapabilities())}`;
  try {
    const res = await fetch(
      `${resolveSiteUrls().apiUrl}/api/catalog?${query}`,
      {
        next: { revalidate: LIVE_CATALOG_REVALIDATE_SECONDS },
        signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
      },
    );
    return res.ok ? readLiveCatalog(await res.json()) : null;
  } catch {
    return null;
  }
}
