import { describe, expect, test } from "bun:test";

import {
	COST_ASSUMPTIONS_BY_ZONE,
	EUR_TO_USD_BUFFERED,
	netMargin,
	planMargin,
} from "./economics";
import {
	HETZNER_IPV4_MONTHLY_EUR,
	HETZNER_OFFERS,
	HETZNER_TRAFFIC_OVERAGE_EUR_PER_TB,
	HETZNER_VOLUME_GB_MONTHLY_EUR,
	planOfferIn,
} from "./hetzner-offers";
import { planInLocation, zoneLocation } from "./location-prices";
import { PRICE_ZONE_LIST, PRICE_ZONES, SELLABLE_PLAN_LIST } from "./plans";
import { POLAR_FEE, polarFeeCents } from "./sale-fees";

describe("Polar fee", () => {
	test("Starter plan: 5% + 1.5% for non-US cards, on the total with up to 27% tax, + 50c", () => {
		expect(POLAR_FEE).toEqual({
			basePct: 0.05,
			fixedCents: 50,
			internationalCardPct: 0.015,
			maxTaxRate: 0.27,
		});
		// 6.5% of $127.00 (a $100.00 invoice with 27% VAT) + 50c.
		expect(polarFeeCents(10_000)).toBeCloseTo(825.5 + 50, 6);
		expect(polarFeeCents(0)).toBe(50);
	});

	test("the worst case is 8.255% of our price, more than the old flat 7%", () => {
		const pct = (polarFeeCents(1_000_000) - 50) / 1_000_000;
		expect(pct).toBeCloseTo(0.082_55, 8);
		expect(pct).toBeGreaterThan(0.07);
	});

	test("net margin is taken after that fee", () => {
		// $29.99 against $24.81 of cost: the fee is $2.98 (8.255% + 50c).
		const fee = polarFeeCents(2999);
		expect(fee).toBeCloseTo(297.57, 2);
		expect(netMargin(2999, 2481)).toBeCloseTo(
			(2999 - fee - 2481) / (2999 - fee),
			10
		);
		expect(netMargin(40, 0)).toBe(Number.NEGATIVE_INFINITY);
	});
});

describe("the margin gate per price zone", () => {
	test("every zone's cost snapshot is the Hetzner offer table converted to USD, Europe at Helsinki", () => {
		for (const zone of PRICE_ZONE_LIST) {
			const costs = COST_ASSUMPTIONS_BY_ZONE[zone.id];
			const cents = (eur: number) => eur * EUR_TO_USD_BUFFERED * 100;
			expect(costs.primaryIpv4MonthlyCents).toBeCloseTo(
				cents(HETZNER_IPV4_MONTHLY_EUR),
				8
			);
			expect(costs.volumeGbMonthlyCents).toBeCloseTo(
				cents(HETZNER_VOLUME_GB_MONTHLY_EUR),
				8
			);
			for (const plan of SELLABLE_PLAN_LIST) {
				// Europe is costed on Helsinki, where its new servers are placed.
				const offer =
					zone.id === "eu"
						? planOfferIn(plan, "hel1")
						: HETZNER_OFFERS[plan.id][zone.id];
				expect(costs.serverTypes[offer.serverType]?.monthlyCents).toBeCloseTo(
					cents(offer.monthlyEur),
					8
				);
			}
		}
	});

	test("the full-month net margin per plan and zone (after the worst-case Polar fee)", () => {
		const table = PRICE_ZONE_LIST.map((zone) => [
			zone.id,
			...SELLABLE_PLAN_LIST.map((base) => {
				const plan = planInLocation(base, zoneLocation(zone));
				const { subscription } = planMargin(
					plan,
					COST_ASSUMPTIONS_BY_ZONE[zone.id]
				);
				const { net } = subscription;
				return Math.round(net * 1000) / 10;
			}),
		]);
		expect(table).toEqual([
			["eu", 8.2, 14.9, 10, 9.2],
			["us", 12.5, 18.1, 13.1, 12.3],
			["sin", 10.7, 17.4, 12.1, 10.9],
		]);
	});

	test("Singapore's small included traffic: a full month still covers 0.4 TB beyond it", () => {
		const zone = PRICE_ZONES.sin;
		const costs = COST_ASSUMPTIONS_BY_ZONE.sin;
		const tbCents =
			HETZNER_TRAFFIC_OVERAGE_EUR_PER_TB.sin * EUR_TO_USD_BUFFERED * 100;
		for (const base of SELLABLE_PLAN_LIST) {
			const plan = planInLocation(base, zoneLocation(zone));
			expect(plan.includedTrafficTb).toBeGreaterThanOrEqual(1);
			const profit =
				plan.priceMonthlyCents -
				polarFeeCents(plan.priceMonthlyCents) -
				planMargin(plan, costs).costs.monthlyCents;
			expect(profit / tbCents).toBeGreaterThanOrEqual(0.4);
		}
	});
});
