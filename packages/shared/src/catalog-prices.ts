import { z } from "zod";

import type { LocationId } from "./locations";
import {
	currentOpenLocations,
	installOpenLocations,
	OpenLocationsSchema,
} from "./open-locations";
import {
	currentPriceBook,
	installPriceBook,
	type PriceBook,
	PriceBookSchema,
} from "./price-book";
import {
	currentSalePauses,
	installSalePauses,
	type SalePauses,
	SalePausesSchema,
} from "./sale-pauses";

/**
 * The live prices, sale pauses and open locations as `GET /api/catalog`
 * carries them (`priceBook`, `salePauses`, `openLocations`; all optional,
 * older APIs send none). Clients install them with
 * {@link installCatalogPrices}, so every price reader (the shared plan and
 * add-on tables), every pause check and every open-location check
 * (`isLocationOpen`) follows the API. React views subscribe with
 * {@link subscribeCatalogPrices} to re-render when they change.
 */

export const CatalogPricesSchema = z.object({
	features: z
		.object({ staticIpAddon: z.boolean().optional() })
		.optional()
		.catch(undefined),
	openLocations: OpenLocationsSchema.optional(),
	priceBook: PriceBookSchema.optional(),
	salePauses: SalePausesSchema.optional(),
});
export type CatalogPrices = z.infer<typeof CatalogPricesSchema>;

export interface InstalledCatalogPrices {
	openLocations: readonly LocationId[];
	priceBook: PriceBook;
	salePauses: SalePauses;
	/**
	 * Whether the platform sells the Static IP add-on (the address and wake
	 * on join). False until a catalog says so: pages then promise neither.
	 */
	staticIpOffered: boolean;
}

let staticIpOffered = false;
const listeners = new Set<() => void>();
let stamp = 0;

/** The installed prices, pauses and open locations. */
export function currentCatalogPrices(): InstalledCatalogPrices {
	return {
		openLocations: currentOpenLocations(),
		priceBook: currentPriceBook(),
		salePauses: currentSalePauses(),
		staticIpOffered,
	};
}

function samePauses(a: SalePauses, b: SalePauses): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

function sameLocations(
	a: readonly LocationId[],
	b: readonly LocationId[]
): boolean {
	return (
		a.every((location) => b.includes(location)) &&
		b.every((location) => a.includes(location))
	);
}

/**
 * Install the prices, pauses and open locations of a catalog answer.
 * Fields it lacks or that do not validate leave the installed ones in
 * place (an older API keeps the seed prices, no pauses and Europe only).
 * Listeners hear about a change only; installing the same answer again is
 * a no-op.
 */
export function installCatalogPrices(body: unknown): InstalledCatalogPrices {
	const parsed = CatalogPricesSchema.safeParse(body);
	if (!parsed.success) {
		return currentCatalogPrices();
	}
	const { features, openLocations, priceBook, salePauses } = parsed.data;
	let changed = false;
	const offered = features?.staticIpAddon ?? staticIpOffered;
	if (offered !== staticIpOffered) {
		staticIpOffered = offered;
		changed = true;
	}
	if (
		priceBook &&
		(priceBook.version !== currentPriceBook().version ||
			priceBook.publishedAt !== currentPriceBook().publishedAt)
	) {
		installPriceBook(priceBook);
		changed = true;
	}
	if (salePauses && !samePauses(salePauses, currentSalePauses())) {
		installSalePauses(salePauses);
		changed = true;
	}
	if (openLocations && !sameLocations(openLocations, currentOpenLocations())) {
		installOpenLocations(openLocations);
		changed = true;
	}
	if (changed) {
		stamp += 1;
		for (const listener of listeners) {
			listener();
		}
	}
	return currentCatalogPrices();
}

/** Call `listener` after each change of the installed catalog values. */
export function subscribeCatalogPrices(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** A number that changes with every change of the installed catalog values. */
export function catalogPricesStamp(): number {
	return stamp;
}
