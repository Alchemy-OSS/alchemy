import { afterEach, describe, expect, it } from "bun:test";

import {
	catalogPricesStamp,
	currentCatalogPrices,
	installCatalogPrices,
	subscribeCatalogPrices,
} from "./catalog-prices";
import { LAUNCH_LOCATIONS } from "./locations";
import {
	currentOpenLocations,
	installOpenLocations,
	isLocationOpen,
} from "./open-locations";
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
	installOpenLocations(LAUNCH_LOCATIONS);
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
		expect(currentOpenLocations()).toEqual(LAUNCH_LOCATIONS);
	});

	it("offers the Static IP add-on only while the catalog sells it", () => {
		expect(currentCatalogPrices().staticIpOffered).toBe(false);
		installCatalogPrices({ features: { staticIpAddon: true } });
		expect(currentCatalogPrices().staticIpOffered).toBe(true);
		installCatalogPrices({ features: { staticIpAddon: "maybe" } });
		expect(currentCatalogPrices().staticIpOffered).toBe(true);
		installCatalogPrices({ features: { staticIpAddon: false } });
		expect(currentCatalogPrices().staticIpOffered).toBe(false);
	});

	it("gives one object until a value changes, then a new one", () => {
		installCatalogPrices({ billingMode: "usage" });
		const before = currentCatalogPrices();
		expect(installCatalogPrices({ billingMode: "usage" })).toBe(before);
		expect(currentCatalogPrices()).toBe(before);
		for (const change of [
			() => installCatalogPrices({ billingMode: "subscription" }),
			() => installCatalogPrices({ features: { staticIpAddon: true } }),
			() => installCatalogPrices({ features: { staticIpAddon: false } }),
			() => installPriceBook(raisedBook),
			() =>
				installSalePauses({
					addons: [],
					plans: [{ planId: "spark", zone: "sin" }],
				}),
			() => installOpenLocations(["sin"]),
		]) {
			const old = currentCatalogPrices();
			change();
			expect(currentCatalogPrices()).not.toBe(old);
			expect(currentCatalogPrices()).toBe(currentCatalogPrices());
		}
	});

	it("keeps the billing mode the catalog reports", () => {
		installCatalogPrices({ billingMode: "usage" });
		expect(currentCatalogPrices().billingMode).toBe("usage");
		installCatalogPrices({ billingMode: "hourly" });
		expect(currentCatalogPrices().billingMode).toBe("usage");
		installCatalogPrices({});
		expect(currentCatalogPrices().billingMode).toBe("usage");
		installCatalogPrices({ billingMode: "subscription" });
		expect(currentCatalogPrices().billingMode).toBe("subscription");
	});

	it("installs the open locations the API reports", () => {
		let calls = 0;
		const stop = subscribeCatalogPrices(() => {
			calls += 1;
		});
		installCatalogPrices({ openLocations: ["fsn1", "nbg1", "hel1", "sin"] });
		installCatalogPrices({ openLocations: ["sin", "hel1", "nbg1", "fsn1"] });
		stop();
		expect(isLocationOpen("sin")).toBe(true);
		expect(isLocationOpen("ash")).toBe(false);
		expect(calls).toBe(1);
	});

	it("keeps the open locations when the list is empty or unknown", () => {
		installCatalogPrices({ openLocations: [] });
		installCatalogPrices({ openLocations: ["fsn1", "mars"] });
		expect(currentOpenLocations()).toEqual(LAUNCH_LOCATIONS);
	});

	it("ignores a malformed price book instead of installing it", () => {
		installCatalogPrices({
			priceBook: { ...raisedBook, plans: { spark: { priceMonthlyCents: -1 } } },
		});
		expect(PLANS.spark.priceMonthlyCents).toBe(2399);
	});
});
