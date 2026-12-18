import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import type { FetchLike } from "../packages/infra/src/hetzner-api";
import {
	COST_ASSUMPTIONS,
	COST_ASSUMPTIONS_BY_ZONE,
	type CostAssumptions,
	EUR_TO_USD_BUFFERED,
	EUR_TO_USD_SNAPSHOT,
	MIN_MONTHLY_CAP_MARGIN,
	MIN_SELLABLE_MARGIN,
} from "../packages/shared/src/economics";
import { installOpenLocations } from "../packages/shared/src/open-locations";
import {
	ALL_LOCATIONS,
	LAUNCH_LOCATIONS,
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
	test("live prices equal to the snapshot pass both gates", async () => {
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
		// One check per price zone with an open location: Europe (Helsinki).
		// Singapore and the US are closed, so they are not gated yet.
		expect(result.zones.map((zone) => zone.zone.id)).toEqual(["eu"]);
		expect(result.output).toContain("Europe (Hetzner's price ratio per plan)");
		const hetzner = seen.find((line) => line.includes("api.hetzner.cloud"));
		expect(hetzner).toContain("https://api.hetzner.cloud/v1/pricing");
		expect(hetzner).toContain("Bearer read-only");
		// The fake answers the ECB with JSON: the caps fall back to the costing rate.
		expect(result.output).toContain(
			`Monthly caps checked at 1 EUR = ${EUR_TO_USD_SNAPSHOT} USD (ECB rate unavailable`
		);
		expect(result.output).toContain("spark");
		expect(result.output).toContain("OK: every sellable price");
		expect(result.output).toContain("Polar meter prices");
	});

	test("every opened zone is checked on its own costs and server types", async () => {
		installOpenLocations(ALL_LOCATIONS);
		try {
			const result = await runUnitEconomics({
				argv: [],
				env: { HCLOUD_TOKEN: "read-only" },
				fetch: fetchJson(pricingFixture()),
			});
			expect(result.exitCode).toBe(0);
			expect(result.zones.map((zone) => zone.zone.id)).toEqual([
				"eu",
				"us",
				"sin",
			]);
			const [, us, singapore] = result.zones;
			const sinCpx22 = singapore?.assumptions.serverTypes.cpx22;
			expect(sinCpx22?.monthlyCents ?? Number.NaN).toBeCloseTo(
				SIN_COST_ASSUMPTIONS.serverTypes.cpx22?.monthlyCents ?? Number.NaN,
				3
			);
			// The US is costed on its own server types.
			const sellable = us?.plans.filter((plan) => plan.sellable) ?? [];
			expect(sellable.map((plan) => plan.hetznerServerType)).toEqual([
				"cpx21",
				"cpx31",
				"cpx41",
				"cpx51",
			]);
			expect(result.output).toContain(
				"Singapore (Hetzner's price ratio per plan)"
			);
			expect(result.output).toContain("United States");
		} finally {
			installOpenLocations(LAUNCH_LOCATIONS);
		}
	});

	test("a price rise below the margin fails with the offending prices", async () => {
		const result = await runUnitEconomics({
			argv: [],
			env: { HCLOUD_TOKEN: "t" },
			// cpx22 at $28.50/month: the Spark cap ($23.99 in Europe) is below cost.
			fetch: fetchJson(pricingFixture({ cpx22: 2850 })),
		});
		expect(result.exitCode).toBe(1);
		expect(result.violations.map((v) => v.subject)).toContain("spark");
		expect(result.output).toContain("FAIL:");
		expect(formatViolations(result.violations)[0]).toContain("eu: spark");
	});

	test("a monthly cap is checked at today's ECB rate when the euro is up", async () => {
		const ecbXml = `<Cube time='2026-12-09'><Cube currency='USD' rate='1.3'/></Cube>`;
		const result = await runUnitEconomics({
			argv: [],
			env: { HCLOUD_TOKEN: "t" },
			fetch: (input, init) =>
				input.includes("ecb.europa.eu")
					? Promise.resolve(new Response(ecbXml))
					: fetchJson(pricingFixture())(input, init),
		});
		// At 1.30 USD per EUR every thin cap is under 2% after fees.
		expect(result.output).toContain("ECB rate of 2026-12-09, 1.3");
		expect(result.exitCode).toBe(1);
		expect(
			result.violations.filter((v) => v.metric === "monthly_cap").length
		).toBeGreaterThan(0);
		expect(result.violations.every((v) => v.metric === "monthly_cap")).toBe(
			true
		);
	});

	test("--cap-eur-to-usd and --cap-margin set the cap gate", async () => {
		const calm = await runUnitEconomics({
			argv: ["--cap-eur-to-usd", String(EUR_TO_USD_SNAPSHOT)],
			env: { HCLOUD_TOKEN: "t" },
			fetch: fetchJson(pricingFixture()),
		});
		expect(calm.exitCode).toBe(0);
		expect(calm.output).toContain("(--cap-eur-to-usd)");
		const strict = await runUnitEconomics({
			argv: ["--snapshot", "--cap-margin", "0.2"],
			env: {},
		});
		expect(strict.exitCode).toBe(1);
		expect(strict.violations.map((v) => v.metric)).toContain("monthly_cap");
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
			capMargin: number;
			minMargin: number;
			ok: boolean;
		};
		expect(parsed.ok).toBe(true);
		expect(parsed.minMargin).toBe(MIN_SELLABLE_MARGIN);
		expect(parsed.capMargin).toBe(MIN_MONTHLY_CAP_MARGIN);
		const strict = await runUnitEconomics({
			argv: ["--snapshot", "--min-margin", "0.5"],
			env: {},
		});
		expect(strict.exitCode).toBe(1);
	});

	test("Azure costs are checked; below cost warns on startup credit and fails with --azure-strict", async () => {
		const result = await runUnitEconomics({ argv: ["--snapshot"], env: {} });
		expect(result.azure.length).toBeGreaterThan(0);
		// CI logs are public: no per-plan Azure table without --azure-details.
		expect(result.output).not.toContain("regions below a floor");
		expect(result.output).toContain("--azure-details");
		const detailed = await runUnitEconomics({
			argv: ["--snapshot", "--azure-details"],
			env: {},
		});
		expect(detailed.output).toContain("regions below a floor");
		expect(detailed.output.length).toBeGreaterThan(result.output.length);
		// Issue #4: at Azure list prices today's plans sell below cost; the
		// servers run on startup credit, so that is a warning, not a failure.
		expect(result.azureStrict).toBe(false);
		expect(result.azureViolations.length).toBeGreaterThan(0);
		expect(result.exitCode).toBe(0);
		expect(result.output).toContain("WARNING (Azure, not failing)");
		const strict = await runUnitEconomics({
			argv: ["--snapshot", "--azure-strict"],
			env: {},
		});
		expect(strict.exitCode).toBe(1);
		expect(strict.output).toContain("FAIL (Azure)");
		const json = JSON.parse(
			(await runUnitEconomics({ argv: ["--snapshot", "--json"], env: {} }))
				.output
		) as { azure: { onStartupCredit: boolean; violations: unknown[] } };
		expect(json.azure.onStartupCredit).toBe(true);
		expect(json.azure.violations.length).toBeGreaterThan(0);
		expect(parseUnitEconomicsArgs(["--azure-strict"]).azureStrict).toBe(true);
		expect(parseUnitEconomicsArgs(["--azure-details"]).azureDetails).toBe(true);
		expect(parseUnitEconomicsArgs([]).azureDetails).toBe(false);
	});

	test("usage errors", async () => {
		expect(() => parseUnitEconomicsArgs(["--nope"])).toThrow("Unknown");
		expect(() => parseUnitEconomicsArgs(["--min-margin", "10"])).toThrow(
			"fraction"
		);
		expect(parseUnitEconomicsArgs(["--eur-to-usd", "1.1"]).eurToUsd).toBe(1.1);
		expect(() => parseUnitEconomicsArgs(["--cap-margin", "2"])).toThrow(
			"fraction"
		);
		expect(parseUnitEconomicsArgs([]).capEurToUsd).toBeNull();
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
