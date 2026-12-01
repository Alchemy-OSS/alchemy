import { z } from "zod";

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
 * The live prices and sale pauses as `GET /api/catalog` carries them
 * (`priceBook`, `salePauses`; both optional, older APIs send neither).
 * Clients install them with {@link installCatalogPrices}, so every price
 * reader (the shared plan and add-on tables) and every pause check follows
 * the API. React views subscribe with {@link subscribeCatalogPrices} to
 * re-render when they change.
 */

export const CatalogPricesSchema = z.object({
	priceBook: PriceBookSchema.optional(),
	salePauses: SalePausesSchema.optional(),
});
export type CatalogPrices = z.infer<typeof CatalogPricesSchema>;

export interface InstalledCatalogPrices {
	priceBook: PriceBook;
	salePauses: SalePauses;
}

const listeners = new Set<() => void>();
let stamp = 0;

/** The installed prices and pauses. */
export function currentCatalogPrices(): InstalledCatalogPrices {
	return { priceBook: currentPriceBook(), salePauses: currentSalePauses() };
}

function samePauses(a: SalePauses, b: SalePauses): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Install the prices and pauses of a catalog answer. Fields it lacks or
 * that do not validate leave the installed ones in place (an older API
 * keeps the seed prices and no pauses). Listeners hear about a change
 * only; installing the same answer again is a no-op.
 */
export function installCatalogPrices(body: unknown): InstalledCatalogPrices {
	const parsed = CatalogPricesSchema.safeParse(body);
	if (!parsed.success) {
		return currentCatalogPrices();
	}
	const { priceBook, salePauses } = parsed.data;
	let changed = false;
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
	if (changed) {
		stamp += 1;
		for (const listener of listeners) {
			listener();
		}
	}
	return currentCatalogPrices();
}

/** Call `listener` after each change of the installed prices or pauses. */
export function subscribeCatalogPrices(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** A number that changes with every change of the installed prices or pauses. */
export function catalogPricesStamp(): number {
	return stamp;
}
