import { describe, expect, test } from "bun:test";

import type { AzureRetailItem } from "@alchemy/shared/price-watch/azure-retail";
import {
	AZURE_SPOT_HOURLY_USD,
	VALUE_OFFERS,
	type ValueOffer,
} from "@alchemy/shared/value-tier";

import {
	MemoryValueCapacityStore,
	readAzureSpotPrices,
	SPOT_PRICE_TTL_MS,
	spotPricesFrom,
	VALUE_PAUSE_MS,
	ValueCapacity,
} from "../src/services/value-capacity";

const REGION_FILTER = /armRegionName eq '([a-z0-9]+)'/;

/**
 * Issue #99: the live Value stock check. Spot of a size is in stock in a
 * region while Azure's public price list still sells it there at no more
 * than twice the costed price, and no refusal or eviction paused it.
 */

const SPARK = VALUE_OFFERS.spark as ValueOffer;
const SMALL_SPOT = "Standard_D2als_v6";
const costed = (region: "eastus" | "southeastasia") =>
	AZURE_SPOT_HOURLY_USD[SMALL_SPOT]?.[region] ?? 0;

const row = (overrides: Partial<AzureRetailItem>): AzureRetailItem => ({
	armRegionName: "southeastasia",
	armSkuName: SMALL_SPOT,
	currencyCode: "USD",
	effectiveStartDate: "2026-01-01T00:00:00Z",
	meterName: "D2als v6 Spot",
	productName: "Virtual Machines Dalsv6 Series",
	retailPrice: 0.0187,
	serviceName: "Virtual Machines",
	skuName: "D2als v6 Spot",
	type: "Consumption",
	unitOfMeasure: "1 Hour",
	...overrides,
});

describe("spotPricesFrom", () => {
	const now = new Date("2026-12-19T00:00:00Z");

	test("keeps Linux Spot rows only", () => {
		const prices = spotPricesFrom(
			[
				row({ retailPrice: 0.0187 }),
				row({ meterName: "D2als v6", retailPrice: 0.09, skuName: "D2als v6" }),
				row({
					meterName: "D2als v6 Low Priority",
					retailPrice: 0.01,
					skuName: "D2als v6 Low Priority",
				}),
				row({
					productName: "Virtual Machines Dalsv6 Series Windows",
					retailPrice: 0.05,
				}),
			],
			now
		);
		expect([...prices]).toEqual([[`southeastasia:${SMALL_SPOT}`, 0.0187]]);
	});

	test("the row in effect that started last wins; a future one waits", () => {
		const prices = spotPricesFrom(
			[
				row({ effectiveStartDate: "2026-01-01T00:00:00Z", retailPrice: 0.02 }),
				row({ effectiveStartDate: "2026-06-01T00:00:00Z", retailPrice: 0.017 }),
				row({ effectiveStartDate: "2027-01-01T00:00:00Z", retailPrice: 0.5 }),
			],
			now
		);
		expect(prices.get(`southeastasia:${SMALL_SPOT}`)).toBe(0.017);
	});
});

describe("readAzureSpotPrices", () => {
	test("reads a few regions per request and follows the pages on Azure's host only", async () => {
		const urls: string[] = [];
		const fetchFn = ((input: string) => {
			urls.push(input);
			const url = new URL(input);
			const region = REGION_FILTER.exec(
				url.searchParams.get("$filter") ?? ""
			)?.[1];
			const next = url.searchParams.has("page")
				? "https://evil.example.com/next"
				: `${input}&page=2`;
			return Promise.resolve(
				Response.json({
					Items: [row({ armRegionName: region ?? "?" })],
					NextPageLink: next,
				})
			);
		}) as typeof fetch;
		const regions = [
			"eastus",
			"eastasia",
			"japaneast",
			"westus2",
			"southeastasia",
		];
		const prices = await readAzureSpotPrices(
			fetchFn,
			[SMALL_SPOT],
			regions,
			new Date("2026-12-19T00:00:00Z")
		);
		// Two requests of up to four regions, each with one more page.
		expect(urls).toHaveLength(4);
		expect(
			urls.every((url) => url.startsWith("https://prices.azure.com/"))
		).toBe(true);
		expect(prices.get(`eastus:${SMALL_SPOT}`)).toBe(0.0187);
		expect(prices.get(`southeastasia:${SMALL_SPOT}`)).toBe(0.0187);
	});

	test("a failed answer throws", async () => {
		const fetchFn = (() =>
			Promise.resolve(
				new Response("busy", { status: 503 })
			)) as unknown as typeof fetch;
		await expect(
			readAzureSpotPrices(fetchFn, [SMALL_SPOT], ["eastus"])
		).rejects.toThrow("503");
	});
});

const setup = (prices: Record<string, number>) => {
	let now = new Date("2026-12-19T00:00:00Z");
	let reads = 0;
	let failing = false;
	const store = new MemoryValueCapacityStore();
	const capacity = new ValueCapacity({
		now: () => now,
		openLocations: () => ["southeastasia", "eastus", "hel1"],
		readSpotPrices: () => {
			reads += 1;
			return failing
				? Promise.reject(new Error("down"))
				: Promise.resolve(new Map(Object.entries(prices)));
		},
		store,
	});
	return {
		capacity,
		fail: (value: boolean) => {
			failing = value;
		},
		later: (ms: number) => {
			now = new Date(now.getTime() + ms);
		},
		reads: () => reads,
		store,
	};
};

describe("ValueCapacity", () => {
	test("in stock while Azure sells Spot of the size at up to twice the costed price", async () => {
		const { capacity } = setup({
			[`eastus:${SMALL_SPOT}`]: costed("eastus") * 2.5,
			[`southeastasia:${SMALL_SPOT}`]: costed("southeastasia") * 2,
		});
		expect(await capacity.spotSizeFor(SPARK, "southeastasia")).toBe(SMALL_SPOT);
		expect(await capacity.inStock("spark", "southeastasia")).toBe(true);
		expect(await capacity.inStock("spark", "eastus")).toBe(false);
	});

	test("no Spot price row: not in stock; a plan without Value or a Hetzner location never is", async () => {
		const { capacity } = setup({
			[`southeastasia:${SMALL_SPOT}`]: costed("southeastasia"),
		});
		expect(await capacity.inStock("ember", "southeastasia")).toBe(false);
		expect(await capacity.inStock("blaze", "southeastasia")).toBe(false);
		expect(await capacity.inStock("spark", "hel1")).toBe(false);
	});

	test("a refusal or an eviction pauses the size in the region for its time", async () => {
		const { capacity, later } = setup({
			[`eastus:${SMALL_SPOT}`]: costed("eastus"),
			[`southeastasia:${SMALL_SPOT}`]: costed("southeastasia"),
		});
		await capacity.record("southeastasia", SMALL_SPOT, "eviction");
		expect(await capacity.inStock("spark", "southeastasia")).toBe(false);
		expect(await capacity.inStock("spark", "eastus")).toBe(true);
		later(VALUE_PAUSE_MS.eviction + 1);
		expect(await capacity.inStock("spark", "southeastasia")).toBe(true);
		await capacity.record("southeastasia", SMALL_SPOT, "capacity");
		later(VALUE_PAUSE_MS.capacity - 1000);
		expect(await capacity.inStock("spark", "southeastasia")).toBe(false);
		expect(VALUE_PAUSE_MS.policy).toBeGreaterThan(VALUE_PAUSE_MS.quota);
	});

	test("prices are read once per period; a failed read keeps the last answer for a day, then sells nothing", async () => {
		const { capacity, fail, later, reads } = setup({
			[`southeastasia:${SMALL_SPOT}`]: costed("southeastasia"),
		});
		await capacity.inStock("spark", "southeastasia");
		await capacity.inStock("spark", "southeastasia");
		expect(reads()).toBe(1);
		fail(true);
		later(SPOT_PRICE_TTL_MS + 1);
		expect(await capacity.inStock("spark", "southeastasia")).toBe(true);
		later(24 * 3_600_000);
		expect(await capacity.inStock("spark", "southeastasia")).toBe(false);
		fail(false);
		expect(await capacity.inStock("spark", "southeastasia")).toBe(true);
	});

	test("stock lists every Value offer in every open Azure region", async () => {
		const { capacity } = setup({
			[`southeastasia:${SMALL_SPOT}`]: costed("southeastasia"),
		});
		const answer = await capacity.stock();
		expect(answer.offers.map((offer) => offer.planId)).toEqual([
			"spark",
			"ember",
		]);
		expect(answer.offers[0]).toMatchObject({
			name: "Value Small",
			priceMonthlyCents: 999,
		});
		expect(answer.stock).toEqual([
			{ inStock: true, location: "southeastasia", planId: "spark" },
			{ inStock: false, location: "eastus", planId: "spark" },
			{ inStock: false, location: "southeastasia", planId: "ember" },
			{ inStock: false, location: "eastus", planId: "ember" },
		]);
	});

	test("an offer without its Polar product is not listed", async () => {
		const capacity = new ValueCapacity({
			onSale: (planId) => planId === "ember",
			openLocations: () => ["southeastasia"],
			readSpotPrices: () => Promise.resolve(new Map()),
			store: new MemoryValueCapacityStore(),
		});
		const answer = await capacity.stock();
		expect(answer.offers.map((offer) => offer.planId)).toEqual(["ember"]);
		expect(answer.stock).toEqual([
			{ inStock: false, location: "southeastasia", planId: "ember" },
		]);
	});
});
