/**
 * Unit-economics gate (v5 H4, user decision: every price re-checkable).
 * Reads Hetzner's live prices (`GET /v1/pricing`, a read-only token is
 * enough), converts them with `costAssumptionsFromPricing` (net prices,
 * EUR → USD with the 1.19 buffer) and prints cost vs price and the margin
 * of every plan and the Static IP add-on, plus the per-minute Polar meter
 * prices. Hetzner's prices differ per location, so it checks every price
 * zone with an open location and a sellable plan (Europe today; Singapore
 * and the United States once opened): the zone's plans as sold there
 * (`zonePlans`: server type and prices) against the most expensive open
 * location of the zone (`zoneCostLocations`: Helsinki for Europe).
 * The live check runs the same core as the API's automatic price watch
 * (`pricingZoneEconomics` in `@alchemy/shared/price-watch/items`).
 *
 *   HCLOUD_TOKEN=… bun scripts/check-unit-economics.ts
 *   bun scripts/check-unit-economics.ts --snapshot        # offline, COST_ASSUMPTIONS
 *   bun scripts/check-unit-economics.ts --json            # machine-readable
 *   … --eur-to-usd 1.12 --min-margin 0.15 --cap-eur-to-usd 1.10 --cap-margin 0.03
 *
 * Two gates (pricing v3):
 * - Monthly caps: margin after worst-case sale fees (`capMargin`: 10.8% of
 *   the price + 50¢, server cost x 1.02) at least `MIN_MONTHLY_CAP_MARGIN`
 *   (2%) or `--cap-margin`. Costs are converted at the higher of today's
 *   ECB rate and the rate the caps were costed at (`capRate`), or at
 *   `--cap-eur-to-usd`.
 * - Every other SELLABLE price (running/h, hibernated/h, both add-on
 *   prices): gross margin, (price − cost) / price, at least
 *   `MIN_SELLABLE_MARGIN` (10%) or `--min-margin`, at the buffered rate.
 *
 * Azure (issue #4): customer servers run on Azure since 9 Dec 2026, so the
 * check also costs every plan with an Azure size in every Azure region of
 * each zone at Azure's public list prices (`azure-costs.ts`: VM, OS disk,
 * static IP), against the same two floors. While the Azure bill is paid
 * from startup credit (`AZURE_ON_STARTUP_CREDIT`) a price below them is a
 * WARNING that does not change the exit code; `--azure-strict` (or the
 * credit ending) makes it fail like a Hetzner violation. CI logs are
 * public, so the text report gives only the Azure verdict and count; the
 * per-plan, per-region table prints with `--azure-details` (or `--json`).
 *
 * Exits 1 when a sellable price in any zone is below its gate; 2 on a usage
 * or API error. Non-sellable (retired) plans are reported but never fail it.
 */

import type { FetchLike } from "../packages/infra/src/hetzner-api";
import { hetznerGet } from "../packages/infra/src/hetzner-api";
import {
	AZURE_ON_STARTUP_CREDIT,
	type AzurePlanCheck,
	type AzureViolation,
	azurePlanChecks,
	azureReport,
	azureViolations,
	formatAzureViolations,
} from "../packages/shared/src/azure-costs";
import {
	type CostAssumptions,
	EUR_TO_USD_BUFFERED,
	type MarginViolation,
	MIN_MONTHLY_CAP_MARGIN,
	MIN_SELLABLE_MARGIN,
	snapshotZoneEconomics,
	type ZoneEconomics,
	zonePlans,
} from "../packages/shared/src/economics";
import { marginReport } from "../packages/shared/src/economics-report";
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
import {
	capRate,
	ECB_DAILY_RATES_URL,
	parseEcbUsdRate,
} from "../packages/shared/src/price-watch/fx";
import { pricingZoneEconomics } from "../packages/shared/src/price-watch/items";

export interface UnitEconomicsArgs {
	/** Print the per-plan, per-region Azure table (kept out of public CI logs). */
	azureDetails: boolean;
	/** Azure prices below a floor fail the check even on startup credit. */
	azureStrict: boolean;
	/** Rate for the monthly caps; null: today's ECB rate (`capRate`). */
	capEurToUsd: number | null;
	/** Least margin after worst-case sale fees for a monthly cap. */
	capMargin: number;
	eurToUsd: number;
	json: boolean;
	minMargin: number;
	snapshot: boolean;
}

const USAGE =
	"Usage: bun scripts/check-unit-economics.ts [--snapshot] [--json] [--azure-strict] [--azure-details] [--eur-to-usd <rate>] [--min-margin <fraction>] [--cap-eur-to-usd <rate>] [--cap-margin <fraction>]";

const readNumber = (flag: string, value: string | undefined): number => {
	const number = Number(value);
	if (value === undefined || !Number.isFinite(number) || number <= 0) {
		throw new Error(`${flag} needs a positive number\n${USAGE}`);
	}
	return number;
};

const readFraction = (flag: string, value: string | undefined): number => {
	const number = readNumber(flag, value);
	if (number >= 1) {
		throw new Error(`${flag} is a fraction (0.10 = 10%)\n${USAGE}`);
	}
	return number;
};

export function parseUnitEconomicsArgs(argv: string[]): UnitEconomicsArgs {
	const args: UnitEconomicsArgs = {
		azureDetails: false,
		azureStrict: false,
		capEurToUsd: null,
		capMargin: MIN_MONTHLY_CAP_MARGIN,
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
		} else if (flag === "--azure-strict") {
			args.azureStrict = true;
		} else if (flag === "--azure-details") {
			args.azureDetails = true;
		} else if (flag === "--eur-to-usd") {
			i += 1;
			args.eurToUsd = readNumber(flag, argv[i]);
		} else if (flag === "--min-margin") {
			i += 1;
			args.minMargin = readFraction(flag, argv[i]);
		} else if (flag === "--cap-eur-to-usd") {
			i += 1;
			args.capEurToUsd = readNumber(flag, argv[i]);
		} else if (flag === "--cap-margin") {
			i += 1;
			args.capMargin = readFraction(flag, argv[i]);
		} else {
			throw new Error(`Unknown argument "${flag}"\n${USAGE}`);
		}
	}
	return args;
}

/**
 * Live margin checks from one `GET /v1/pricing`: one per price zone with
 * an open location and a sellable plan, each costed on the zone's most
 * expensive open location.
 */
export async function fetchLiveZoneEconomics(options: {
	capEurToUsd: number;
	capMargin: number;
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
		capEurToUsd: options.capEurToUsd,
		capMinimum: options.capMargin,
		eurToUsd: options.eurToUsd,
		minimum: options.minMargin,
	});
}

/** Today's ECB USD per EUR, or null when the ECB cannot be read. */
export async function fetchEcbUsdRate(
	fetchImpl: FetchLike = fetch
): Promise<{ date: string; rate: number } | null> {
	try {
		const response = await fetchImpl(ECB_DAILY_RATES_URL, {
			headers: { Accept: "application/xml, text/xml" },
		});
		return response.ok ? parseEcbUsdRate(await response.text()) : null;
	} catch {
		return null;
	}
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

/** "monthly caps 2.0% after fees, other prices 10.0% gross". */
const gateText = (args: UnitEconomicsArgs): string =>
	`monthly caps ${percent(args.capMargin)} after fees, other prices ${percent(args.minMargin)} gross`;

/** Where the monthly caps' EUR to USD rate came from, for the report. */
const capRateText = (
	rate: number,
	fromFlag: boolean,
	ecb: { date: string; rate: number } | null
): string => {
	if (fromFlag) {
		return `1 EUR = ${rate} USD (--cap-eur-to-usd)`;
	}
	if (ecb) {
		return `1 EUR = ${rate} USD (the higher of the ECB rate of ${ecb.date}, ${ecb.rate}, and the costing rate)`;
	}
	return `1 EUR = ${rate} USD (ECB rate unavailable: the costing rate)`;
};

/**
 * The Azure line of the report: OK, a WARNING while the Azure bill is paid
 * from startup credit, or FAIL with `--azure-strict` / without the credit.
 */
export const azureVerdict = (
	below: readonly AzureViolation[],
	strict: boolean,
	gate: string,
	details = true
): string => {
	if (below.length === 0) {
		return `Azure OK: every sellable price clears the gate at Azure list prices (${gate}).`;
	}
	const head = strict
		? `FAIL (Azure): ${below.length} price(s) below the gate at Azure list prices (${gate}).`
		: `WARNING (Azure, not failing): ${below.length} price(s) below the gate at Azure list prices (${gate}). They sell at a loss once the Azure startup credit ends; set AZURE_ON_STARTUP_CREDIT to false in azure-costs.ts then, or run with --azure-strict.`;
	if (!details) {
		return `${head}\n  Which ones: run locally with --azure-details (not printed in public CI logs).`;
	}
	return [
		head,
		...formatAzureViolations(below).map((line) => `  ${line}`),
	].join("\n");
};

export interface UnitEconomicsResult {
	/** The Europe (base price zone) costs. */
	assumptions: CostAssumptions;
	/** Every sellable plan with an Azure size, per zone and Azure region. */
	azure: AzurePlanCheck[];
	/** Whether Azure violations fail the check (`--azure-strict` or no startup credit). */
	azureStrict: boolean;
	/** Azure prices below a floor; they fail the check only when `azureStrict`. */
	azureViolations: AzureViolation[];
	exitCode: number;
	output: string;
	/** Every zone's violations. */
	violations: MarginViolation[];
	/** One check per open price zone with a sellable plan, Europe first. */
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
	let capRateNote: string;
	if (args.snapshot) {
		zones = snapshotZoneEconomics(args.minMargin, undefined, args.capMargin);
		capRateNote = "the snapshot rate";
	} else {
		const token = options.env.HCLOUD_TOKEN?.trim();
		if (!token) {
			throw new Error(
				"HCLOUD_TOKEN is required (a read-only token is enough); use --snapshot to check the committed COST_ASSUMPTIONS offline"
			);
		}
		const ecb =
			args.capEurToUsd === null
				? await fetchEcbUsdRate(options.fetch ?? fetch)
				: null;
		const capEurToUsd = args.capEurToUsd ?? capRate(ecb?.rate ?? null);
		capRateNote = capRateText(capEurToUsd, args.capEurToUsd !== null, ecb);
		zones = await fetchLiveZoneEconomics({
			capEurToUsd,
			capMargin: args.capMargin,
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
	const azure = azurePlanChecks();
	const azureBelow = azureViolations(azure, args.minMargin, args.capMargin);
	const azureStrict = args.azureStrict || !AZURE_ON_STARTUP_CREDIT;
	const exitCode =
		violations.length > 0 || (azureStrict && azureBelow.length > 0) ? 1 : 0;
	const output = args.json
		? JSON.stringify(
				{
					assumptions,
					azure: {
						checks: azure,
						onStartupCredit: AZURE_ON_STARTUP_CREDIT,
						strict: azureStrict,
						violations: azureBelow,
					},
					capMargin: args.capMargin,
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
						`${zone.zone.name} (Hetzner's price ratio per plan)`,
						{ cap: args.capMargin, gross: args.minMargin }
					),
					"",
				]),
				`Monthly caps checked at ${capRateNote}.`,
				"",
				...meterPriceLines(),
				"",
				violations.length > 0
					? [
							`FAIL: ${violations.length} sellable price(s) below the gate (${gateText(args)}):`,
							...formatViolations(violations).map((line) => `  ${line}`),
						].join("\n")
					: `OK: every sellable price clears the gate (${gateText(args)}).`,
				"",
				...(args.azureDetails ? [azureReport(azure, azureBelow), ""] : []),
				azureVerdict(
					azureBelow,
					azureStrict,
					gateText(args),
					args.azureDetails
				),
			].join("\n");
	return {
		assumptions,
		azure,
		azureStrict,
		azureViolations: azureBelow,
		exitCode,
		output,
		violations,
		zones,
	};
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
