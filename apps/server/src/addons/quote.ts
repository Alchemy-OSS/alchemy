import {
	type AddonCatalogEntry,
	getCatalogEntry,
} from "@alchemy/shared/addon-catalog";
import {
	type AddonPrice,
	addonCredits,
	addonHourlyCents,
	addonPrice,
} from "@alchemy/shared/addon-prices";

import { badRequest, conflict, notFound } from "../lib/errors";

/**
 * How an add-on is paid (add-ons wave, decision 2): with the server's own
 * billing ("plan") or from the account's credits.
 */
export type AddonPayMode = "credits" | "plan";

/** Who pays and for which server (null for account add-ons). */
export interface AddonPayer {
	accountId: string;
	serverId: string | null;
}

/** What an add-on costs for a quantity, in one way of paying. */
export interface AddonQuote {
	addonId: string;
	/** Credits a month for the whole quantity (1 credit is 1 US cent). */
	creditsMonthly: number;
	/** Price per hour in cents for the whole quantity (usage billing). */
	hourlyCents: number;
	mode: AddonPayMode;
	/** Price a month in cents for the whole quantity. */
	monthlyCents: number;
	quantity: number;
	/** Unit of the quantity ("gb", "database"); absent for on/off add-ons. */
	unit?: string;
}

/** The catalog entry and price row of a sold add-on (404 otherwise). */
export function soldAddon(addonId: string): {
	entry: AddonCatalogEntry;
	price: AddonPrice;
} {
	const entry = getCatalogEntry(addonId);
	const price = entry && !entry.included ? addonPrice(addonId) : undefined;
	if (!(entry && price)) {
		throw notFound(`Unknown add-on "${addonId}"`);
	}
	return { entry, price };
}

/** Highest quantity the price file allows for one server or account. */
export function addonQuantityLimit(price: AddonPrice): number | null {
	const limits = price.limits ?? {};
	return limits.maxPerServer ?? limits.maxGbPerServer ?? null;
}

/**
 * Refuses a quantity that is not a whole number of at least 1 (400), a
 * switched add-on above 1 (400) and more than the price file's limit (409
 * `addon_limit`).
 */
export function assertAddonQuantity(
	entry: Pick<AddonCatalogEntry, "kind" | "name">,
	price: AddonPrice,
	quantity: number
): void {
	if (!Number.isInteger(quantity) || quantity < 1) {
		throw badRequest("The quantity must be a whole number of at least 1");
	}
	if (entry.kind === "switch" && quantity !== 1) {
		throw badRequest(`"${entry.name}" is either on or off`);
	}
	const limit = addonQuantityLimit(price);
	if (limit !== null && quantity > limit) {
		throw conflict(
			`"${entry.name}" allows at most ${limit} per server`,
			"addon_limit"
		);
	}
}

/**
 * The price of an add-on for a quantity, in one way of paying: every price
 * is per unit, so the quantity multiplies it (5 databases cost 5 times one).
 * Refuses an unknown or included id (404), a way of paying the catalog does
 * not name (400) and a bad quantity (see {@link assertAddonQuantity}).
 */
export function quoteAddon(
	addonId: string,
	quantity: number,
	mode: AddonPayMode
): AddonQuote {
	const { entry, price } = soldAddon(addonId);
	if (!entry.payWith.includes(mode)) {
		throw badRequest(`"${entry.name}" cannot be paid with ${mode}`);
	}
	assertAddonQuantity(entry, price, quantity);
	return {
		addonId,
		creditsMonthly: addonCredits(price) * quantity,
		hourlyCents: addonHourlyCents(price) * quantity,
		mode,
		monthlyCents: price.monthlyCents * quantity,
		quantity,
		...(price.unit ? { unit: price.unit } : {}),
	};
}
