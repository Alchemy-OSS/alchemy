import { describe, expect, test } from "bun:test";

import { MIN_SELLABLE_MARGIN } from "./economics";
import {
	HETZNER_IPV4_MONTHLY_EUR,
	HETZNER_OFFERS,
	HETZNER_VOLUME_GB_MONTHLY_EUR,
	hetznerVolumeGb,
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
	LAUNCH_LOCATIONS,
	type LocationId,
	PRICE_ZONES,
	planZoneSlug,
	priceZoneOf,
	zoneLocationIds,
} from "./locations";
import { PLAN_LIST, PLANS, type Plan, SELLABLE_PLAN_LIST } from "./plans";

/** ECB reference rate on 2026-11-27, the rate of the 2026-11-28 price sheet. */
const USD_PER_EUR = 1.0957;
const HOURS_PER_MONTH = 730;

/** Our Hetzner cost in USD cents: server + primary IPv4 + Volume. */
function hetznerCost(plan: Plan, location: LocationId) {
	const offer = planOfferIn(plan, location);
	const cents = (eur: number) => eur * USD_PER_EUR * 100;
	const volumeGb = hetznerVolumeGb(plan);
	const volumeMonthly = cents(volumeGb * HETZNER_VOLUME_GB_MONTHLY_EUR);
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

/**
 * Pricing v3 costs the Europe monthly caps on Helsinki and keeps the
 * running hourly rates costed on Nuremberg, so a zone's cap scales from
 * Helsinki's monthly server price and its hourly rate from Nuremberg's.
 */
describe("location price ratios", () => {
	test("are Hetzner's monthly server price ratio per plan, against Helsinki", () => {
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
			["spark", 1, 1, 1.6064, 1.94, 1.94],
			["ember", 1, 1, 1.6335, 2.0837, 2.0837],
			["blaze", 1, 1, 1.5848, 2.0425, 2.0425],
			["colossus", 1, 1, 1.5566, 2.154, 2.154],
		]);
	});

	test("equal the zone's server price over Helsinki's monthly and Nuremberg's hourly one", () => {
		for (const plan of PLAN_LIST) {
			const helsinki = planOfferIn(plan, "hel1");
			const nuremberg = planOfferIn(plan, "nbg1");
			for (const zone of ["sin", "us"] as const) {
				const offer = HETZNER_OFFERS[plan.id][zone];
				expect(zonePriceRatio(plan, zone)).toBeCloseTo(
					offer.monthlyEur / helsinki.monthlyEur,
					12
				);
				expect(zonePriceRatio(plan, zone, "priceHourlyCents")).toBeCloseTo(
					offer.hourlyEur / nuremberg.hourlyEur,
					12
				);
			}
			for (const location of ALL_LOCATIONS) {
				expect(locationPriceRatio(plan, location)).toBe(
					zonePriceRatio(plan, priceZoneOf(location).id)
				);
			}
			expect(zonePriceRatio(plan, "eu")).toBe(1);
			expect(zonePriceRatio(plan, "eu", "priceHourlyCents")).toBe(1);
		}
	});
});

describe("plans as sold in a location", () => {
	test("Europe is the base: its plans are the ones in PLANS, with Hetzner's Volume sizes", () => {
		for (const plan of PLAN_LIST) {
			for (const location of ["fsn1", "nbg1", "hel1"] as const) {
				expect(planInLocation(plan, location)).toEqual({
					...plan,
					volumeGb: hetznerVolumeGb(plan),
				});
			}
		}
	});

	test("issue #100: Azure regions get the raised storage, Hetzner keeps its Volumes", () => {
		const storage = (location: LocationId) =>
			PLAN_LIST.map((plan) => [
				plan.id,
				planInLocation(plan, location).volumeGb,
			]);
		expect(storage("southeastasia")).toEqual([
			["spark", 50],
			["ember", 80],
			["blaze", 120],
			["inferno", 160],
			["colossus", 160],
			["titan", 200],
		]);
		expect(storage("hel1")).toEqual([
			["spark", 15],
			["ember", 30],
			["blaze", 80],
			["inferno", 160],
			["colossus", 160],
			["titan", 200],
		]);
		expect(planInLocation(PLANS.spark, "southeastasia").diskGb).toBe(82);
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
			[3899, 7.5, 0.2],
			[7099, 13.7, 0.4],
			[13_499, 26.3, 1],
			[24_999, 48.9, 2],
		]);
		expect(table("ash")).toEqual([
			[4699, 9.1, 0.2],
			[8999, 17.5, 0.4],
			[17_399, 33.9, 1],
			[34_499, 67.6, 2],
		]);
		expect(table("hil")).toEqual(table("ash"));
	});

	test("the monthly cap ends in .99 and is never below base x ratio", () => {
		for (const plan of PLAN_LIST) {
			for (const location of ALL_LOCATIONS) {
				const prices = planPricesIn(plan, location);
				const ratio = locationPriceRatio(plan, location);
				const hourlyRatio = locationPriceRatio(
					plan,
					location,
					"priceHourlyCents"
				);
				expect(prices.priceMonthlyCents % 100).toBe(99);
				expect(prices.priceMonthlyCents).toBeGreaterThanOrEqual(
					plan.priceMonthlyCents * ratio
				);
				expect(prices.priceHourlyCents).toBeGreaterThanOrEqual(
					plan.priceHourlyCents * hourlyRatio - 1e-9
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

	test("every location keeps at least the gross margin of the Europe location its price is costed on, and at least 10%", () => {
		// The caps are costed on Helsinki, so every location that sells a cap
		// (the launch locations and the other zones) keeps Helsinki's margin;
		// the hourly rates are costed on Nuremberg, so every location keeps
		// Nuremberg's hourly margin.
		const capLocations = [
			...LAUNCH_LOCATIONS,
			...zoneLocationIds(["sin", "us"]),
		];
		for (const plan of SELLABLE_PLAN_LIST) {
			const helsinki = margins(plan, "hel1");
			const nuremberg = margins(plan, "nbg1");
			expect(helsinki.monthly).toBeGreaterThanOrEqual(MIN_SELLABLE_MARGIN);
			expect(nuremberg.hourly).toBeGreaterThanOrEqual(MIN_SELLABLE_MARGIN);
			for (const location of capLocations) {
				expect(margins(plan, location).monthly).toBeGreaterThanOrEqual(
					helsinki.monthly - 1e-9
				);
			}
			for (const location of ALL_LOCATIONS) {
				expect(margins(plan, location).hourly).toBeGreaterThanOrEqual(
					nuremberg.hourly - 1e-9
				);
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
