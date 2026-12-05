/**
 * Unit-economics gate (v5 H4, user decision: every price re-checkable).
 * Reads Hetzner's live prices (`GET /v1/pricing`, a read-only token is
 * enough), converts them with `costAssumptionsFromPricing` (net prices,
 * EUR → USD with the 1.19 buffer) and prints cost vs price and the margin
 * of every plan and the Static IP add-on, plus the per-minute Polar meter
 * prices. Hetzner's prices differ per location, so it checks every price
 * zone that has a sellable plan (Europe, United States, Singapore): the
 * zone's plans as sold there (`zonePlans`: server type and prices) against
 * the most expensive location of the zone.
 * The live check runs the same core as the API's automatic price watch
 * (`pricingZoneEconomics` in `@alchemy/shared/price-watch/items`).
 *
 *   HCLOUD_TOKEN=… bun scripts/check-unit-economics.ts
 *   bun scripts/check-unit-economics.ts --snapshot        # offline, COST_ASSUMPTIONS
 *   bun scripts/check-unit-economics.ts --json            # machine-readable
 *   … --eur-to-usd 1.12 --min-margin 0.15
 *
 * Exits 1 when any SELLABLE price (monthly, running/h, hibernated/h, both
 * add-on prices) in any zone has a gross margin, (price − cost) / price,
 * below `MIN_SELLABLE_MARGIN` (10%) or `--min-margin`; 2 on a usage or
 * API error. Non-sellable (retired) plans are reported but never fail it.
 */

import type { FetchLike } from "../packages/infra/src/hetzner-api";
import { hetznerGet } from "../packages/infra/src/hetzner-api";
import {
	type CostAssumptions,
	EUR_TO_USD_BUFFERED,
	type MarginViolation,
	MIN_SELLABLE_MARGIN,
	marginReport,
	snapshotZoneEconomics,
	type ZoneEconomics,
	zonePlans,
} from "../packages/shared/src/economics";
import { locationPriceRatio } from "../packages/shared/src/hetzner-offers";
import { HetznerPricingResponseSchema } from "../packages/shared/src/hetzner-pricing";
import { zoneLocation } from "../packages/shared/src/location-prices";
import {
	PLAN_LIST,
	PRICE_ZONE_LIST,
	pricePerMinuteCents,
	STATIC_IP_ADDON,
	USAGE_MINIMUM_EVENT_NAME,
} from "../packages/shared/src/plans";
import { currentPriceBook } from "../packages/shared/src/price-book";
import { pricingZoneEconomics } from "../packages/shared/src/price-watch/items";

export interface UnitEconomicsArgs {
	eurToUsd: number;
	json: boolean;
	minMargin: number;
	snapshot: boolean;
}

const USAGE =
	"Usage: bun scripts/check-unit-economics.ts [--snapshot] [--json] [--eur-to-usd <rate>] [--min-margin <fraction>]";

const readNumber = (flag: string, value: string | undefined): number => {
	const number = Number(value);
	if (value === undefined || !Number.isFinite(number) || number <= 0) {
		throw new Error(`${flag} needs a positive number\n${USAGE}`);
	}
	return number;
};

export function parseUnitEconomicsArgs(argv: string[]): UnitEconomicsArgs {
	const args: UnitEconomicsArgs = {
		eurToUsd: EUR_TO_USD_BUFFERED,
		json: false,
		minMargin: MIN_SELLABLE_MARGIN,
		snapshot: false,
	};
	for (let i = 0; i < argv.length; i += 1) {
		const flag = argv[i];
		if (flag === "--snapshot") {
			args.snapshot = true;
		} else if (flag === "--json") {
			args.json = true;
		} else if (flag === "--eur-to-usd") {
			i += 1;
			args.eurToUsd = readNumber(flag, argv[i]);
		} else if (flag === "--min-margin") {
			i += 1;
			args.minMargin = readNumber(flag, argv[i]);
			if (args.minMargin >= 1) {
				throw new Error(`--min-margin is a fraction (0.10 = 10%)\n${USAGE}`);
			}
		} else {
			throw new Error(`Unknown argument "${flag}"\n${USAGE}`);
		}
	}
	return args;
}

/**
 * Live margin checks from one `GET /v1/pricing`: one per price zone that
 * has a sellable plan, each costed on the zone's most expensive location.
 */
export async function fetchLiveZoneEconomics(options: {
	eurToUsd: number;
	fetch?: FetchLike;
	minMargin: number;
	now?: Date;
	token: string;
}): Promise<ZoneEconomics[]> {
	const body = await hetznerGet("/pricing", {
		fetch: options.fetch,
		token: options.token,
	});
	const parsed = HetznerPricingResponseSchema.safeParse(body);
	if (!parsed.success) {
		throw new Error(
			`Unexpected Hetzner /v1/pricing response: ${parsed.error.issues
				.map((issue) => `${issue.path.join(".")}: ${issue.message}`)
				.join("; ")}`
		);
	}
	// The price watch job's own core, so the script and the job never disagree.
	return pricingZoneEconomics(parsed.data, {
		asOf: (options.now ?? new Date()).toISOString().slice(0, 10),
		book: currentPriceBook(),
		eurToUsd: options.eurToUsd,
		minimum: options.minMargin,
	});
}

const percent = (value: number): string =>
	Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "n/a";

/** One line per violation, e.g. `eu: spark running_hourly_gross 8.2% < 10.0%`. */
export const formatViolations = (violations: MarginViolation[]): string[] =>
	violations.map(
		(violation) =>
			`${violation.zone ?? "eu"}: ${violation.subject} ${violation.metric} ${percent(violation.margin)} < ${percent(violation.minimum)}`
	);

/**
 * Per-minute meter prices for Polar (cents/60), so its meters match the
 * plans as sold in each price zone (`zonePlans`): running minutes have a
 * meter per zone, asleep minutes cost the same everywhere.
 */
export const meterPriceLines = (): string[] => [
	"Polar meter prices (cents per minute):",
	...PRICE_ZONE_LIST.flatMap((zone) =>
		zonePlans(zone, PLAN_LIST)
			.filter((plan) => plan.sellable)
			.map(
				(plan) =>
					`  ${zone.id.padEnd(4)} ${plan.id.padEnd(9)} running ${pricePerMinuteCents(plan.priceHourlyCents).toFixed(5)}  hibernated ${pricePerMinuteCents(plan.priceHibernatedHourlyCents).toFixed(5)}`
			)
	),
	`  ${STATIC_IP_ADDON.id.padEnd(9)} exists  ${pricePerMinuteCents(STATIC_IP_ADDON.priceHourlyCents).toFixed(5)}`,
	`  minimum   ${USAGE_MINIMUM_EVENT_NAME} sum(metadata.cents) at 1.00000 per unit`,
];

export interface UnitEconomicsResult {
	/** The Europe (base price zone) costs. */
	assumptions: CostAssumptions;
	exitCode: number;
	output: string;
	/** Every zone's violations. */
	violations: MarginViolation[];
	/** One check per price zone with a sellable plan, Europe first. */
	zones: ZoneEconomics[];
}

/** The whole check, with injectable env/fetch (tests). */
export async function runUnitEconomics(options: {
	argv: string[];
	env: Record<string, string | undefined>;
	fetch?: FetchLike;
	now?: Date;
}): Promise<UnitEconomicsResult> {
	const args = parseUnitEconomicsArgs(options.argv);
	let zones: ZoneEconomics[];
	if (args.snapshot) {
		zones = snapshotZoneEconomics(args.minMargin);
	} else {
		const token = options.env.HCLOUD_TOKEN?.trim();
		if (!token) {
			throw new Error(
				"HCLOUD_TOKEN is required (a read-only token is enough); use --snapshot to check the committed COST_ASSUMPTIONS offline"
			);
		}
		zones = await fetchLiveZoneEconomics({
			eurToUsd: args.eurToUsd,
			fetch: options.fetch,
			minMargin: args.minMargin,
			now: options.now,
			token,
		});
	}
	const [base] = zones;
	if (!base) {
		throw new Error("No price zone has a sellable plan");
	}
	const { assumptions } = base;
	const violations = zones.flatMap((zone) => zone.violations);
	const exitCode = violations.length > 0 ? 1 : 0;
	const output = args.json
		? JSON.stringify(
				{
					assumptions,
					minMargin: args.minMargin,
					ok: exitCode === 0,
					violations,
					zones: zones.map((zone) => ({
						assumptions: zone.assumptions,
						id: zone.zone.id,
						plans: zone.plans.map((plan) => ({
							id: plan.id,
							priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
							priceHourlyCents: plan.priceHourlyCents,
							priceMonthlyCents: plan.priceMonthlyCents,
							ratio: locationPriceRatio(plan, zoneLocation(zone.zone)),
							sellable: plan.sellable,
							serverType: plan.hetznerServerType,
						})),
						violations: zone.violations,
					})),
				},
				null,
				2
			)
		: [
				...zones.flatMap((zone) => [
					marginReport(
						zone.assumptions,
						zone.plans,
						`${zone.zone.name} (Hetzner's price ratio per plan)`
					),
					"",
				]),
				...meterPriceLines(),
				"",
				violations.length > 0
					? [
							`FAIL: ${violations.length} sellable price(s) below the ${percent(args.minMargin)} gross margin:`,
							...formatViolations(violations).map((line) => `  ${line}`),
						].join("\n")
					: `OK: every sellable price has at least ${percent(args.minMargin)} gross margin.`,
			].join("\n");
	return { assumptions, exitCode, output, violations, zones };
}

if (import.meta.main) {
	try {
		const result = await runUnitEconomics({
			argv: process.argv.slice(2),
			env: process.env,
		});
		console.log(result.output);
		process.exit(result.exitCode);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}
