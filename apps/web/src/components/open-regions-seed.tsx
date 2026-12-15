"use client";

import { catalogPricesStamp } from "@alchemy/shared/catalog-prices";
import {
	currentOpenLocations,
	installOpenLocations,
} from "@alchemy/shared/open-locations";
import type { LocationId } from "@alchemy/shared/plans";

/**
 * The open regions a server-rendered page read from the live catalog,
 * handed to the client components after it. Server components and client
 * components each keep their own copy of the installed regions, so without
 * this the plan cards would first render Helsinki until the browser loads
 * the catalog. Render it before the components that show regions. In the
 * browser it only fills in a page's first load; a catalog the browser
 * already loaded wins.
 */
export function OpenRegionsSeed({
	locations,
}: {
	locations: readonly LocationId[];
}) {
	const browser = typeof window !== "undefined";
	if (
		(!browser || catalogPricesStamp() === 0) &&
		locations.length > 0 &&
		locations.join() !== currentOpenLocations().join()
	) {
		installOpenLocations(locations);
	}
	return null;
}
