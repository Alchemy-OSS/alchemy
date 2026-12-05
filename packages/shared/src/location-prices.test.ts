import { describe, expect, test } from "bun:test";

import { MIN_SELLABLE_MARGIN } from "./economics";
import {
	HETZNER_IPV4_HOURLY_EUR,
	HETZNER_IPV4_MONTHLY_EUR,
	HETZNER_VOLUME_GB_MONTHLY_EUR,
	locationPriceRatio,
	planOfferIn,
} from "./hetzner-offers";
import {
	planInLocation,
	planPriceRegions,
	planPricesIn,
	planZoneKey,
	planZoneSlug,
} from "./location-prices";
import {
	ALL_LOCATIONS,
	type LocationId,
	PLAN_LIST,
	PLANS,
	type Plan,
	SELLABLE_PLAN_LIST,
} from "./plans";

/** ECB reference rate on 2026-11-27, the rate of the 2026-11-28 price sheet. */
const USD_PER_EUR = 1.0957;
const HOURS_PER_MONTH = 730;

/** Our Hetzner cost in USD cents: server + primary IPv4 + Volume. */
function hetznerCost(plan: Plan, location: LocationId) {
	const offer = planOfferIn(plan, location);
	const cents = (eur: number) => eur * USD_PER_EUR * 100;
	const volumeMonthly = cents(plan.volumeGb * HETZNER_VOLUME_GB_MONTHLY_EUR);
	return {
		hourly:
			cents(offer.hourlyEur + HETZNER_IPV4_HOURLY_EUR) +
			volumeMonthly / HOURS_PER_MONTH,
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
	test("follow Hetzner's price per plan, rounded up to 2 decimals", () => {
		expect(
			SELLABLE_PLAN_LIST.map((plan) => [
				plan.id,
				locationPriceRatio(plan, "nbg1"),
				locationPriceRatio(plan, "hel1"),
				locationPriceRatio(plan, "sin"),
				locationPriceRatio(plan, "ash"),
				locationPriceRatio(plan, "hil"),
			])
		).toEqual([
			["spark", 1, 1, 1.36, 1.63, 1.63],
			["ember", 1, 1, 1.38, 1.76, 1.76],
			["blaze", 1, 1, 1.35, 1.73, 1.73],
			["colossus", 1, 1, 1.33, 1.83, 1.83],
		]);
	});

	test("never fall below Hetzner's own monthly or hourly ratio", () => {
		for (const plan of PLAN_LIST) {
			const eu = planOfferIn(plan, "nbg1");
			for (const location of ALL_LOCATIONS) {
				const here = planOfferIn(plan, location);
				const ratio = locationPriceRatio(plan, location);
				expect(ratio).toBeGreaterThanOrEqual(
					(here.monthlyEur + HETZNER_IPV4_MONTHLY_EUR) /
						(eu.monthlyEur + HETZNER_IPV4_MONTHLY_EUR) -
						1e-9
				);
				expect(ratio).toBeGreaterThanOrEqual(
					(here.hourlyEur + HETZNER_IPV4_HOURLY_EUR) /
						(eu.hourlyEur + HETZNER_IPV4_HOURLY_EUR) -
						1e-9
				);
			}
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
			[14_599, 26.4, 1],
			[26_599, 49.1, 2],
		]);
		expect(table("ash")).toEqual([
			[4899, 9, 0.2],
			[10_299, 17.5, 0.4],
			[18_699, 33.8, 1],
			[36_599, 67.6, 2],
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

describe("regions for the pricing page and the deploy wizard", () => {
	test("groups the open locations as Europe, United States and Asia with one price each", () => {
		const regions = planPriceRegions(PLANS.spark);
		expect(
			regions.map((region) => [
				region.region,
				region.locations.map((location) => location.id),
				region.plan.priceMonthlyCents,
				region.plan.vcpu,
			])
		).toEqual([
			["Europe", ["fsn1", "hel1", "nbg1"], 2999, 2],
			["United States", ["ash", "hil"], 4899, 3],
			["Asia", ["sin"], 4099, 2],
		]);
	});

	test("a retired plan is sold nowhere", () => {
		expect(planPriceRegions(PLANS.titan)).toEqual([]);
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
});
