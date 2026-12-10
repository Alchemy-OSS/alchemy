import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import type { FetchLike } from "../packages/infra/src/hetzner-api";
import {
	COST_ASSUMPTIONS,
	COST_ASSUMPTIONS_BY_ZONE,
	type CostAssumptions,
	EUR_TO_USD_BUFFERED,
	MIN_SELLABLE_MARGIN,
} from "../packages/shared/src/economics";
import {
	PRICE_ZONE_LIST,
	USAGE_MINIMUM_EVENT_NAME,
} from "../packages/shared/src/plans";
import {
	formatViolations,
	meterPriceLines,
	parseUnitEconomicsArgs,
	runUnitEconomics,
} from "./check-unit-economics";

/** EUR price string (net) that converts back to `usdCents` with the buffer. */
const eur = (usdCents: number) => {
	const value = (usdCents / 100 / EUR_TO_USD_BUFFERED).toFixed(10);
	return { gross: value, net: value };
};

const SIN_COST_ASSUMPTIONS = COST_ASSUMPTIONS_BY_ZONE.sin;

/** Every location with the cost snapshot of its price zone. */
const LOCATION_COSTS = PRICE_ZONE_LIST.flatMap((zone) =>
	zone.locations.map((location) => ({
		costs: COST_ASSUMPTIONS_BY_ZONE[zone.id],
		location,
	}))
);

/** One price entry per location (every price zone). */
const locationPrices = (
	monthlyUsdCents: (zone: CostAssumptions) => number,
	hourlyUsdCents?: (zone: CostAssumptions) => number,
	where: (zone: CostAssumptions) => boolean = () => true
) =>
	LOCATION_COSTS.filter(({ costs }) => where(costs)).map(
		({ location, costs }) => ({
			location,
			...(hourlyUsdCents === undefined
				? {}
				: { price_hourly: eur(hourlyUsdCents(costs)) }),
			price_monthly: eur(monthlyUsdCents(costs)),
		})
	);

/** Every server type of every zone's snapshot (the US adds cpx21 ... cpx51). */
const SERVER_TYPES = [
	...new Set(
		Object.values(COST_ASSUMPTIONS_BY_ZONE).flatMap((zone) =>
			Object.keys(zone.serverTypes)
		)
	),
];

/**
 * A `GET /v1/pricing` body whose prices equal the committed snapshots
 * (every price zone; a type is listed only where Hetzner sells it). An
 * override is a monthly price in USD cents for one server type in every
 * location that sells it.
 */
const pricingFixture = (overrides: Record<string, number> = {}) => ({
	pricing: {
		currency: "EUR",
		floating_ips: [
			{
				prices: locationPrices((zone) => zone.floatingIpv4MonthlyCents),
				type: "ipv4",
			},
		],
		primary_ips: [
			{
				prices: locationPrices(
					(zone) => zone.primaryIpv4MonthlyCents,
					(zone) => zone.primaryIpv4MonthlyCents / 730
				),
				type: "ipv4",
			},
		],
		server_types: SERVER_TYPES.map((name) => {
			const override = overrides[name];
			const cost = (zone: CostAssumptions) => {
				const snapshot = zone.serverTypes[name];
				if (!snapshot) {
					throw new Error(`No ${name} snapshot in a zone`);
				}
				return snapshot;
			};
			return {
				id: 1,
				name,
				prices: locationPrices(
					(zone) => override ?? cost(zone).monthlyCents,
					(zone) =>
						override === undefined ? cost(zone).hourlyCents : override / 600,
					(zone) => name in zone.serverTypes
				),
			};
		}),
		vat_rate: "19.000000",
		volume: { price_per_gb_month: eur(COST_ASSUMPTIONS.volumeGbMonthlyCents) },
	},
});

const fetchJson =
	(body: unknown, seen: string[] = []): FetchLike =>
	(input, init) => {
		seen.push(`${input} ${init?.headers?.Authorization ?? ""}`);
		return Promise.resolve(Response.json(body));
	};

describe("check-unit-economics", () => {
	test("live prices equal to the snapshot pass the 10% gate", async () => {
		const seen: string[] = [];
		const result = await runUnitEconomics({
			argv: [],
			env: { HCLOUD_TOKEN: "read-only" },
			fetch: fetchJson(pricingFixture(), seen),
			now: new Date("2026-10-24T12:00:00Z"),
		});
		expect(result.exitCode).toBe(0);
		expect(result.violations).toEqual([]);
		expect(result.assumptions.source).toBe("live");
		expect(result.assumptions.asOf).toBe("2026-10-24");
		const cpx22Monthly = (assumptions: CostAssumptions): number =>
			Object.entries(assumptions.serverTypes).find(
				([type]) => type === "cpx22"
			)?.[1].monthlyCents ?? Number.NaN;
		expect(cpx22Monthly(result.assumptions)).toBeCloseTo(
			cpx22Monthly(COST_ASSUMPTIONS),
			3
		);
		// One check per price zone with a sellable plan, each on its own costs.
		expect(result.zones.map((zone) => zone.zone.id)).toEqual([
			"eu",
			"us",
			"sin",
		]);
		const [, us, singapore] = result.zones;
		expect(
			cpx22Monthly(singapore?.assumptions ?? COST_ASSUMPTIONS)
		).toBeCloseTo(cpx22Monthly(SIN_COST_ASSUMPTIONS), 3);
		// The US is costed on its own server types.
		expect(
			us?.plans.filter((plan) => plan.sellable).map((p) => p.hetznerServerType)
		).toEqual(["cpx21", "cpx31", "cpx41", "cpx51"]);
		expect(result.output).toContain(
			"Singapore (Hetzner's price ratio per plan)"
		);
		expect(result.output).toContain("United States");
		expect(seen[0]).toContain("https://api.hetzner.cloud/v1/pricing");
		expect(seen[0]).toContain("Bearer read-only");
		expect(result.output).toContain("spark");
		expect(result.output).toContain("OK: every sellable price");
		expect(result.output).toContain("Polar meter prices");
	});

	test("a price rise below the margin fails with the offending prices", async () => {
		const result = await runUnitEconomics({
			argv: [],
			env: { HCLOUD_TOKEN: "t" },
			// cpx22 at $28.50/month: Spark ($29.99 in Europe) is well under 10%.
			fetch: fetchJson(pricingFixture({ cpx22: 2850 })),
		});
		expect(result.exitCode).toBe(1);
		expect(result.violations.map((v) => v.subject)).toContain("spark");
		expect(result.output).toContain("FAIL:");
		expect(formatViolations(result.violations)[0]).toContain("eu: spark");
	});

	test("retired plans never fail the gate", async () => {
		const result = await runUnitEconomics({
			argv: [],
			env: { HCLOUD_TOKEN: "t" },
			fetch: fetchJson(pricingFixture({ ccx33: 100_000 })),
		});
		expect(result.exitCode).toBe(0);
		expect(result.output).toContain("titan");
	});

	test("--snapshot runs offline; --json is machine-readable", async () => {
		const result = await runUnitEconomics({
			argv: ["--snapshot", "--json"],
			env: {},
		});
		expect(result.exitCode).toBe(0);
		const parsed = JSON.parse(result.output) as {
			minMargin: number;
			ok: boolean;
		};
		expect(parsed.ok).toBe(true);
		expect(parsed.minMargin).toBe(MIN_SELLABLE_MARGIN);
		const strict = await runUnitEconomics({
			argv: ["--snapshot", "--min-margin", "0.5"],
			env: {},
		});
		expect(strict.exitCode).toBe(1);
	});

	test("usage errors", async () => {
		expect(() => parseUnitEconomicsArgs(["--nope"])).toThrow("Unknown");
		expect(() => parseUnitEconomicsArgs(["--min-margin", "10"])).toThrow(
			"fraction"
		);
		expect(parseUnitEconomicsArgs(["--eur-to-usd", "1.1"]).eurToUsd).toBe(1.1);
		await expect(runUnitEconomics({ argv: [], env: {} })).rejects.toThrow(
			"HCLOUD_TOKEN"
		);
		await expect(
			runUnitEconomics({
				argv: [],
				env: { HCLOUD_TOKEN: "t" },
				fetch: fetchJson({ pricing: { currency: "EUR" } }),
			})
		).rejects.toThrow("Unexpected Hetzner /v1/pricing response");
	});

	test("meter prices are cents per minute of the sellable plans", () => {
		const lines = meterPriceLines();
		expect(lines.some((line) => line.includes("spark"))).toBe(true);
		expect(lines.some((line) => line.includes("titan"))).toBe(false);
		expect(lines.some((line) => line.includes("static-ip"))).toBe(true);
		expect(lines.at(-1)).toContain(USAGE_MINIMUM_EVENT_NAME);
	});
});

describe("unit-economics docs", () => {
	const doc = readFileSync(
		new URL(
			"../apps/fumadocs/content/docs/self-hosting/unit-economics.mdx",
			import.meta.url
		),
		"utf8"
	);

	test("document the usage-minimum meter, not a Polar account minimum", () => {
		expect(doc).toContain(USAGE_MINIMUM_EVENT_NAME);
		expect(doc).toContain("metadata.cents");
		expect(doc).not.toContain("Set the account's monthly minimum");
	});

	test("the printed meter block matches the script output", () => {
		for (const line of meterPriceLines()) {
			expect(doc).toContain(line);
		}
	});
});
