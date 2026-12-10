import { afterEach, describe, expect, it } from "bun:test";
import { ADDONS } from "@alchemy/shared/addons";
import { planPricesIn } from "@alchemy/shared/location-prices";
import { installOpenLocations } from "@alchemy/shared/open-locations";
import {
	LAUNCH_LOCATIONS,
	PLANS,
	PRICE_ZONE_LIST,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import { type PriceBook, SEED_PRICE_BOOK } from "@alchemy/shared/price-book";

import {
	perMinuteAmount,
	polarCatalogFor,
	productOnSale,
	productSlug,
} from "../src/price-watch/polar-catalog";
import {
	POLAR_TAX_BEHAVIOR,
	pricesMatch,
	syncPolarCatalog,
} from "../src/price-watch/polar-sync";
import {
	activePrices,
	fakePolar,
	memoryCatalogIds,
} from "./helpers/price-watch-fakes";

const raisedSpark = (monthly: number, hourly = 5.5): PriceBook => ({
	...structuredClone(SEED_PRICE_BOOK),
	plans: {
		...structuredClone(SEED_PRICE_BOOK.plans),
		spark: {
			priceHibernatedHourlyCents:
				SEED_PRICE_BOOK.plans.spark?.priceHibernatedHourlyCents ?? 0,
			priceHourlyCents: hourly,
			priceMonthlyCents: monthly,
		},
	},
	publishedAt: "2026-12-01T06:00:00.000Z",
	version: 1,
});

describe("polarCatalogFor", () => {
	it("builds one fixed monthly product per sellable plan and price zone, and per add-on, for subscription billing", () => {
		const catalog = polarCatalogFor(raisedSpark(3199), "subscription");
		expect(catalog.meters).toEqual([]);
		expect(catalog.products).toHaveLength(
			SELLABLE_PLAN_LIST.length * PRICE_ZONE_LIST.length + ADDONS.length
		);
		const product = (key: string) =>
			catalog.products.find((candidate) => candidate.key === key);
		expect(product("plan:spark")?.prices).toEqual([
			{ amountCents: 3199, kind: "fixed" },
		]);
		expect(product("plan:spark")?.slug).toBe("spark");
		// Each zone's product follows the book's base price through Hetzner's ratio.
		for (const [zone, location] of [
			["us", "ash"],
			["sin", "sin"],
		] as const) {
			const zoneProduct = product(`plan:spark:${zone}`);
			expect(zoneProduct?.slug).toBe(`spark-${zone}`);
			expect(zoneProduct?.prices).toEqual([
				{
					amountCents: planPricesIn(
						{ ...PLANS.spark, priceMonthlyCents: 3199 },
						location
					).priceMonthlyCents,
					kind: "fixed",
				},
			]);
		}
		// Pricing v3: zone caps scale from Helsinki's monthly server price.
		expect(product("plan:spark:us")?.prices).toEqual([
			{ amountCents: 6299, kind: "fixed" },
		]);
		expect(product("plan:colossus:sin")?.prices).toEqual([
			{ amountCents: 24_999, kind: "fixed" },
		]);
	});

	it("builds metered plan products with running, asleep, add-on and minimum prices for usage billing", () => {
		const catalog = polarCatalogFor(raisedSpark(3199, 6), "usage");
		const spark = catalog.products.find(
			(product) => product.key === "plan:spark"
		);
		expect(
			spark?.prices.map((price) => price.kind === "metered" && price.meterKey)
		).toEqual([
			"meter:spark:running",
			"meter:spark:running:us",
			"meter:spark:running:sin",
			"meter:spark:hibernated",
			...ADDONS.map((addon) => `meter:addon:${addon.meterState}`),
			"meter:minimum",
		]);
		expect(spark?.prices.slice(0, 4)).toEqual([
			{
				kind: "metered",
				meterKey: "meter:spark:running",
				unitAmount: perMinuteAmount(6),
			},
			{
				kind: "metered",
				meterKey: "meter:spark:running:us",
				unitAmount: perMinuteAmount(
					planPricesIn({ ...PLANS.spark, priceHourlyCents: 6 }, "ash")
						.priceHourlyCents
				),
			},
			{
				kind: "metered",
				meterKey: "meter:spark:running:sin",
				unitAmount: perMinuteAmount(
					planPricesIn({ ...PLANS.spark, priceHourlyCents: 6 }, "sin")
						.priceHourlyCents
				),
			},
			{
				kind: "metered",
				meterKey: "meter:spark:hibernated",
				unitAmount: perMinuteAmount(PLANS.spark.priceHibernatedHourlyCents),
			},
		]);
		// Running minutes outside Europe have their own event; the Europe
		// meter keeps the event Polar already counts.
		const meter = (key: string) =>
			catalog.meters.find((candidate) => candidate.key === key);
		expect(meter("meter:spark:running")?.clauses).toEqual([
			{ property: "name", value: "gameserver.runtime" },
			{ property: "planId", value: "spark" },
			{ property: "state", value: "running" },
		]);
		expect(meter("meter:spark:running:us")?.clauses).toEqual([
			{ property: "name", value: "gameserver.runtime.us" },
			{ property: "planId", value: "spark" },
			{ property: "state", value: "running" },
		]);
		expect(meter("meter:spark:running:sin")?.name).toBe(
			"Small minutes running (Singapore)"
		);
		expect(meter("meter:spark:hibernated")?.clauses[0]).toEqual({
			property: "name",
			value: "gameserver.runtime",
		});
		expect(catalog.meters.map((entry) => entry.key)).toContain("meter:minimum");
		expect(polarCatalogFor(SEED_PRICE_BOOK, "disabled")).toEqual({
			meters: [],
			products: [],
		});
	});

	it("rounds a per-minute price up at Polar's 12 decimals, never down", () => {
		expect(perMinuteAmount(6)).toBe("0.100000000000");
		expect(perMinuteAmount(5.5)).toBe("0.091666666667");
	});

	it("maps catalog keys to POLAR_PRODUCTS slugs", () => {
		expect(productSlug("plan:spark")).toBe(
			SELLABLE_PLAN_LIST.find((plan) => plan.id === "spark")?.polarSlug ?? null
		);
		expect(productSlug("plan:spark:us")).toBe("spark-us");
		expect(productSlug("plan:colossus:sin")).toBe("colossus-sin");
		expect(productSlug("plan:spark:mars")).toBeNull();
		expect(productSlug("addon:static-ip")).toBe("static-ip");
		expect(productSlug("meter:spark:running")).toBeNull();
		expect(productSlug("plan:nope")).toBeNull();
	});
});

describe("productOnSale", () => {
	afterEach(() => {
		installOpenLocations(LAUNCH_LOCATIONS);
	});

	it("sells add-ons and Europe's plans always, another zone's plans only while it is open", () => {
		expect(productOnSale("plan:spark")).toBe(true);
		expect(productOnSale("addon:static-ip")).toBe(true);
		expect(productOnSale("plan:spark:us")).toBe(false);
		expect(productOnSale("plan:spark:sin")).toBe(false);
		expect(productOnSale("plan:spark:mars")).toBe(false);
		installOpenLocations([...LAUNCH_LOCATIONS, "ash"]);
		expect(productOnSale("plan:spark:us")).toBe(true);
		expect(productOnSale("plan:spark:sin")).toBe(false);
	});
});

describe("syncPolarCatalog", () => {
	it("creates every product of an empty Polar account, then has nothing to do", async () => {
		const polar = fakePolar();
		const ids = memoryCatalogIds();
		const spec = polarCatalogFor(SEED_PRICE_BOOK, "usage");
		const first = await syncPolarCatalog(spec, {
			api: polar,
			ids,
			products: {},
		});
		expect(first.createdProducts).toHaveLength(SELLABLE_PLAN_LIST.length);
		expect(first.createdMeters.length).toBeGreaterThan(0);
		expect(Object.keys(first.productIds)).toHaveLength(
			SELLABLE_PLAN_LIST.length
		);
		const [spark] = activePrices(polar, "plan:spark");
		expect(spark?.meterId).toBe(ids.entries.get("meter:spark:running"));

		polar.calls.length = 0;
		const second = await syncPolarCatalog(spec, {
			api: polar,
			ids,
			products: {},
		});
		expect(second.createdProducts).toEqual([]);
		expect(second.updatedProducts).toEqual([]);
		expect(polar.calls.filter((call) => call !== "getProductPrices")).toEqual(
			[]
		);
	});

	it("replaces only the prices that changed and archives the old ones", async () => {
		const polar = fakePolar();
		const ids = memoryCatalogIds();
		await syncPolarCatalog(polarCatalogFor(SEED_PRICE_BOOK, "subscription"), {
			api: polar,
			ids,
			products: {},
		});
		const result = await syncPolarCatalog(
			polarCatalogFor(raisedSpark(3199), "subscription"),
			{ api: polar, ids, products: {} }
		);
		// The base price moved, so every zone's Small product follows it.
		expect(result.updatedProducts).toEqual([
			"plan:spark",
			"plan:spark:us",
			"plan:spark:sin",
		]);
		expect(activePrices(polar, "plan:spark")).toEqual([
			{
				amountType: "fixed",
				isArchived: false,
				priceAmount: 3199,
				taxBehavior: "exclusive",
			},
		]);
	});

	it("creates every price tax-exclusive, in both billing modes", async () => {
		expect(POLAR_TAX_BEHAVIOR).toBe("exclusive");
		for (const mode of ["subscription", "usage"] as const) {
			const polar = fakePolar();
			const spec = polarCatalogFor(SEED_PRICE_BOOK, mode);
			await syncPolarCatalog(spec, {
				api: polar,
				ids: memoryCatalogIds(),
				products: {},
			});
			const prices = spec.products.flatMap((product) =>
				activePrices(polar, product.key)
			);
			expect(prices.length).toBeGreaterThan(0);
			for (const price of prices) {
				expect(price.taxBehavior).toBe("exclusive");
			}
		}
	});

	it("replaces a price that is not tax-exclusive, even at the same amount", async () => {
		const polar = fakePolar();
		const ids = memoryCatalogIds();
		const spec = polarCatalogFor(SEED_PRICE_BOOK, "subscription");
		await syncPolarCatalog(spec, { api: polar, ids, products: {} });
		const [spark] = activePrices(polar, "plan:spark");
		for (const taxBehavior of ["location", "inclusive", null]) {
			expect(
				pricesMatch(
					[
						{
							...(spark ?? { amountType: "fixed", isArchived: false }),
							taxBehavior,
						},
					],
					[
						{
							amountType: "fixed",
							priceAmount: spark?.priceAmount ?? 0,
							taxBehavior: "exclusive",
						},
					]
				)
			).toBe(false);
		}
		const product = polar.products.get(ids.entries.get("plan:spark") ?? "");
		for (const price of product?.prices ?? []) {
			price.taxBehavior = "location";
		}
		const result = await syncPolarCatalog(spec, {
			api: polar,
			ids,
			products: {},
		});
		expect(result.updatedProducts).toEqual(["plan:spark"]);
		expect(activePrices(polar, "plan:spark")[0]?.taxBehavior).toBe("exclusive");
	});

	it("leaves prices alone in create-only mode and never reports an env product id as created", async () => {
		const polar = fakePolar();
		const ids = memoryCatalogIds();
		await syncPolarCatalog(polarCatalogFor(SEED_PRICE_BOOK, "subscription"), {
			api: polar,
			ids,
			products: {},
		});
		polar.calls.length = 0;
		const sparkSlug = productSlug("plan:spark") ?? "";
		const envProducts = { [sparkSlug]: ids.entries.get("plan:spark") ?? "" };
		const result = await syncPolarCatalog(
			polarCatalogFor(raisedSpark(3199), "subscription"),
			{ api: polar, createOnly: true, ids, products: envProducts }
		);
		expect(polar.calls).toEqual([]);
		expect(result.productIds[sparkSlug]).toBeUndefined();
		expect(activePrices(polar, "plan:spark")[0]?.priceAmount).toBe(
			SEED_PRICE_BOOK.plans.spark?.priceMonthlyCents
		);
	});

	it("continues after a failure without creating a product twice", async () => {
		const polar = fakePolar();
		const ids = memoryCatalogIds();
		const spec = polarCatalogFor(SEED_PRICE_BOOK, "subscription");
		let creates = 0;
		polar.failWhen = (name) => {
			if (name !== "createProduct") {
				return false;
			}
			creates += 1;
			return creates === 3;
		};
		await expect(
			syncPolarCatalog(spec, { api: polar, ids, products: {} })
		).rejects.toThrow("Polar answered 500");
		expect(polar.products.size).toBe(2);
		polar.failWhen = null;
		await syncPolarCatalog(spec, { api: polar, ids, products: {} });
		expect(polar.products.size).toBe(spec.products.length);
	});
});
