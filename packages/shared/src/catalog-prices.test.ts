import { afterEach, describe, expect, it } from "bun:test";

import {
	catalogPricesStamp,
	installCatalogPrices,
	subscribeCatalogPrices,
} from "./catalog-prices";
import { PLANS } from "./plans";
import { installPriceBook, SEED_PRICE_BOOK } from "./price-book";
import {
	currentSalePauses,
	installSalePauses,
	isPlanPausedAnywhere,
	NO_SALE_PAUSES,
} from "./sale-pauses";

const raisedBook = {
	...structuredClone(SEED_PRICE_BOOK),
	plans: {
		...structuredClone(SEED_PRICE_BOOK.plans),
		spark: {
			...(SEED_PRICE_BOOK.plans.spark as NonNullable<
				(typeof SEED_PRICE_BOOK.plans)[string]
			>),
			priceMonthlyCents: 3099,
		},
	},
	publishedAt: "2026-12-01T00:00:00.000Z",
	version: 1,
};

afterEach(() => {
	installPriceBook(SEED_PRICE_BOOK);
	installSalePauses(NO_SALE_PAUSES);
});

describe("installCatalogPrices", () => {
	it("installs the catalog's prices and pauses and tells listeners once", () => {
		let calls = 0;
		const stop = subscribeCatalogPrices(() => {
			calls += 1;
		});
		const body = {
			plans: [],
			priceBook: raisedBook,
			salePauses: { addons: [], plans: [{ planId: "spark", zone: "sin" }] },
		};
		const before = catalogPricesStamp();
		installCatalogPrices(body);
		installCatalogPrices(body);
		stop();
		expect(PLANS.spark.priceMonthlyCents).toBe(3099);
		expect(isPlanPausedAnywhere(currentSalePauses(), "spark")).toBe(true);
		expect(calls).toBe(1);
		expect(catalogPricesStamp()).toBe(before + 1);
	});

	it("keeps the seed prices and no pauses for an older API's catalog", () => {
		installCatalogPrices({ billingMode: "subscription", plans: [] });
		expect(PLANS.spark.priceMonthlyCents).toBe(2399);
		expect(currentSalePauses()).toEqual(NO_SALE_PAUSES);
	});

	it("ignores a malformed price book instead of installing it", () => {
		installCatalogPrices({
			priceBook: { ...raisedBook, plans: { spark: { priceMonthlyCents: -1 } } },
		});
		expect(PLANS.spark.priceMonthlyCents).toBe(2399);
	});
});
