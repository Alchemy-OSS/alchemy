import { describe, expect, test } from "bun:test";

import { MIN_SELLABLE_MARGIN } from "./economics";
import {
	HETZNER_IPV4_MONTHLY_EUR,
	HETZNER_VOLUME_GB_MONTHLY_EUR,
	locationPriceRatio,
	planOfferIn,
	zonePriceRatio,
} from "./hetzner-offers";
import {
	planInLocation,
	planPricesIn,
	planZoneKey,
	zoneLocation,
} from "./location-prices";
import {
	ALL_LOCATIONS,
	type LocationId,
	PRICE_ZONES,
	planZoneSlug,
} from "./locations";
import { PLAN_LIST, PLANS, type Plan, SELLABLE_PLAN_LIST } from "./plans";

/** ECB reference rate on 2026-11-27, the rate of the 2026-11-28 price sheet. */
const USD_PER_EUR = 1.0957;
const HOURS_PER_MONTH = 730;

/** Our Hetzner cost in USD cents: server + primary IPv4 + Volume. */
function hetznerCost(plan: Plan, location: LocationId) {
	const offer = planOfferIn(plan, location);
	const cents = (eur: number) => eur * USD_PER_EUR * 100;
	const volumeMonthly = cents(plan.volumeGb * HETZNER_VOLUME_GB_MONTHLY_EUR);
	const ipv4Hourly = HETZNER_IPV4_MONTHLY_EUR / HOURS_PER_MONTH;
	return {
		hourly:
			cents(offer.hourlyEur + ipv4Hourly) + volumeMonthly / HOURS_PER_MONTH,
		monthly: cents(offer.monthlyEur + HETZNER_IPV4_MONTHLY_EUR) + volumeMonthly,
	};
}

function margins(plan: Plan, location: LocationId) {
	const sold = planInLocation(plan, location);
	const cost = hetznerCost(plan, location);
	return {
		hourly: (sold.priceHourlyCents - cost.hourly) / sold.priceHourlyCents,
		monthly: (sold.priceMonthlyCents - cost.monthly) / sold.priceMonthlyCents,
	};
}

describe("location price ratios", () => {
	test("are Hetzner's monthly server price ratio per plan", () => {
		const rounded = (ratio: number) => Math.round(ratio * 10_000) / 10_000;
		expect(
			SELLABLE_PLAN_LIST.map((plan) => [
				plan.id,
				locationPriceRatio(plan, "nbg1"),
				locationPriceRatio(plan, "hel1"),
				rounded(locationPriceRatio(plan, "sin")),
				rounded(locationPriceRatio(plan, "ash")),
				rounded(locationPriceRatio(plan, "hil")),
			])
		).toEqual([
			["spark", 1, 1, 1.3592, 1.6414, 1.6414],
			["ember", 1, 1, 1.3804, 1.7608, 1.7608],
			["blaze", 1, 1, 1.3454, 1.7339, 1.7339],
			["colossus", 1, 1, 1.3231, 1.8308, 1.8308],
		]);
	});

	test("equal the zone's monthly server price over the Europe one", () => {
		for (const plan of PLAN_LIST) {
			const eu = planOfferIn(plan, "nbg1");
			for (const location of ALL_LOCATIONS) {
				const here = planOfferIn(plan, location);
				expect(locationPriceRatio(plan, location)).toBeCloseTo(
					here.monthlyEur / eu.monthlyEur,
					12
				);
			}
			expect(zonePriceRatio(plan, "eu")).toBe(1);
		}
	});
});

describe("plans as sold in a location", () => {
	test("Europe is the base: its plans are the ones in PLANS", () => {
		for (const plan of PLAN_LIST) {
			for (const location of ["fsn1", "nbg1", "hel1"] as const) {
				expect(planInLocation(plan, location)).toEqual(plan);
			}
		}
	});

	test("the price table: monthly cap, running and asleep per hour", () => {
		const table = (location: LocationId) =>
			SELLABLE_PLAN_LIST.map((plan) => {
				const prices = planPricesIn(plan, location);
				return [
					prices.priceMonthlyCents,
					prices.priceHourlyCents,
					prices.priceHibernatedHourlyCents,
				];
			});
		expect(table("sin")).toEqual([
			[4099, 7.5, 0.2],
			[8099, 13.7, 0.4],
			[14_599, 26.3, 1],
			[26_499, 48.9, 2],
		]);
		expect(table("ash")).toEqual([
			[4999, 9.1, 0.2],
			[10_299, 17.5, 0.4],
			[18_799, 33.9, 1],
			[36_699, 67.6, 2],
		]);
		expect(table("hil")).toEqual(table("ash"));
	});

	test("the monthly cap ends in .99 and is never below base x ratio", () => {
		for (const plan of PLAN_LIST) {
			for (const location of ALL_LOCATIONS) {
				const prices = planPricesIn(plan, location);
				const ratio = locationPriceRatio(plan, location);
				expect(prices.priceMonthlyCents % 100).toBe(99);
				expect(prices.priceMonthlyCents).toBeGreaterThanOrEqual(
					plan.priceMonthlyCents * ratio
				);
				expect(prices.priceHourlyCents).toBeGreaterThanOrEqual(
					plan.priceHourlyCents * ratio - 1e-9
				);
				// A sleeping server costs only its Volume, priced the same everywhere.
				expect(prices.priceHibernatedHourlyCents).toBe(
					plan.priceHibernatedHourlyCents
				);
			}
		}
	});

	test("US specs: 3 vCPU on Small, smaller disks on Large and Extra Large", () => {
		const specs = (location: LocationId) =>
			SELLABLE_PLAN_LIST.map((plan) => {
				const sold = planInLocation(plan, location);
				return [
					sold.hetznerServerType,
					sold.vcpu,
					sold.memoryMb,
					sold.diskGb,
					sold.includedTrafficTb,
				];
			});
		expect(specs("ash")).toEqual([
			["cpx21", 3, 4096, 80, 2],
			["cpx31", 4, 8192, 160, 3],
			["cpx41", 8, 16_384, 240, 4],
			["cpx51", 16, 32_768, 360, 5],
		]);
		expect(specs("sin")).toEqual([
			["cpx22", 2, 4096, 80, 1],
			["cpx32", 4, 8192, 160, 2],
			["cpx42", 8, 16_384, 320, 3],
			["cpx62", 16, 32_768, 640, 5],
		]);
		expect(specs("fsn1")).toEqual([
			["cpx22", 2, 4096, 80, 20],
			["cpx32", 4, 8192, 160, 20],
			["cpx42", 8, 16_384, 320, 20],
			["cpx62", 16, 32_768, 640, 20],
		]);
	});

	test("every location keeps at least the plan's EU gross margin, and at least 10%", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			const eu = margins(plan, "nbg1");
			expect(eu.monthly).toBeGreaterThanOrEqual(MIN_SELLABLE_MARGIN);
			expect(eu.hourly).toBeGreaterThanOrEqual(MIN_SELLABLE_MARGIN);
			for (const location of ALL_LOCATIONS) {
				const here = margins(plan, location);
				expect(here.monthly).toBeGreaterThanOrEqual(eu.monthly - 1e-9);
				expect(here.hourly).toBeGreaterThanOrEqual(eu.hourly - 1e-9);
			}
		}
	});
});

describe("Polar products per price zone", () => {
	test("Europe keeps the plan's slug and key; other zones add the zone", () => {
		expect(planZoneSlug(PLANS.spark, "eu")).toBe("spark");
		expect(planZoneSlug(PLANS.spark, "sin")).toBe("spark-sin");
		expect(planZoneSlug(PLANS.spark, "us")).toBe("spark-us");
		expect(planZoneKey("spark", "eu")).toBe("plan:spark");
		expect(planZoneKey("spark", "us")).toBe("plan:spark:us");
	});

	test("a zone is priced at its first location", () => {
		expect(zoneLocation(PRICE_ZONES.eu)).toBe("fsn1");
		expect(zoneLocation(PRICE_ZONES.sin)).toBe("sin");
		expect(planPricesIn(PLANS.spark, zoneLocation(PRICE_ZONES.us))).toEqual(
			planPricesIn(PLANS.spark, "hil")
		);
	});
});
