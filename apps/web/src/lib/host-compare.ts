import { formatCents } from "@alchemy/shared/plans";

import { formatRate } from "./format";
import { type EstimatePlan, usageEstimate } from "./price-estimate";

/**
 * The pricing page's comparison with other hosts: what a 4 GB Minecraft
 * server costs for a month, by how many hours a day it is online.
 *
 * Alchemy's side comes from the plan catalog, so it follows every price
 * change. The other hosts' prices are typed in below, each read from that
 * host's own pricing page on `COMPARED_ON`. They go stale: read the pages
 * again, then update the figures and the date together. Never add a figure
 * that was not read from the host's own page.
 */

/** The day every price and feature below was read. */
export const COMPARED_ON = "28 November 2026";

/** Server sizes the comparison can be set to, in MB. Every host lists both. */
export const COMPARE_SIZES_MB = [4096, 8192] as const;
export type CompareSize = (typeof COMPARE_SIZES_MB)[number];

/** ECB reference rate of 27 November 2026, for hosts that price in euros. */
export const USD_PER_EUR = 1.0957;

/** Hours a day the comparison can be set to. */
export const COMPARE_HOURS = [1, 3, 8, 24] as const;
export type CompareHours = (typeof COMPARE_HOURS)[number];

/** A flat price for the month, or a rate for each hour online. */
export type RivalPrice =
	| { kind: "flat"; monthlyCents: number }
	| {
			/** Most a month can cost, in the host's currency; null without a cap. */
			capMonthly: number | null;
			currency: "EUR" | "USD";
			/** Price of an hour online, in the host's currency. */
			hourly: number;
			kind: "hourly";
			/** Least a month costs (a storage fee), in the host's currency. */
			minimumMonthly: number;
	  };

export interface RivalHost {
	/** How the host bills, in a few words, shown under its name. */
	billing: string;
	id: string;
	name: string;
	/** The host's price for each size compared. */
	prices: Readonly<Record<CompareSize, RivalPrice>>;
	/** The page the prices were read from. */
	source: string;
}

export const RIVAL_HOSTS: readonly RivalHost[] = [
	{
		// "1 credit per GB of RAM per hour", "each of which is worth €0.01". The
		// storage fee of 10 credits a month is waived once usage passes it.
		billing: "By the hour, no monthly limit",
		id: "exaroton",
		name: "exaroton",
		prices: {
			4096: {
				capMonthly: null,
				currency: "EUR",
				hourly: 0.04,
				kind: "hourly",
				minimumMonthly: 0.1,
			},
			8192: {
				capMonthly: null,
				currency: "EUR",
				hourly: 0.08,
				kind: "hourly",
				minimumMonthly: 0.1,
			},
		},
		source:
			"https://support.exaroton.com/hc/en-us/articles/360019687657-Pricing",
	},
	{
		// From the page's calculator. 4 GB: "€0.02 per hour while running · 20
		// credits", "Compute is capped at €10.00/month at this size". 8 GB: "€0.04
		// per hour ... capped at €20.00/month". The first 10 GB of storage are free.
		billing: "By the hour, with a monthly limit",
		id: "voxelrun",
		name: "VoxelRun",
		prices: {
			4096: {
				capMonthly: 10,
				currency: "EUR",
				hourly: 0.02,
				kind: "hourly",
				minimumMonthly: 0,
			},
			8192: {
				capMonthly: 20,
				currency: "EUR",
				hourly: 0.04,
				kind: "hourly",
				minimumMonthly: 0,
			},
		},
		source: "https://voxelrun.com/en/pricing",
	},
	{
		// With the page set to USD: "4gb ... $11.99 / MONTHLY", "8gb ... $23.99 /
		// MONTHLY" ("Monthly $2.99 / GB"). The page shows the visitor's own
		// currency at first; pick USD in its currency menu to read these.
		billing: "Flat monthly price",
		id: "bisect",
		name: "BisectHosting",
		prices: {
			4096: { kind: "flat", monthlyCents: 1199 },
			8192: { kind: "flat", monthlyCents: 2399 },
		},
		source: "https://www.bisecthosting.com/minecraft-servers",
	},
	{
		// "4 GB RAM ... Recurring Price $14.99", "8 GB RAM ... Recurring Price
		// $27.99", billed monthly. The 60% off covers the first month only.
		billing: "Flat monthly price",
		id: "apex",
		name: "Apex Hosting",
		prices: {
			4096: { kind: "flat", monthlyCents: 1499 },
			8192: { kind: "flat", monthlyCents: 2799 },
		},
		source: "https://apexminecrafthosting.com/pricing/",
	},
	{
		// With "Monthly" billing picked (see all 12 plans): "IRON 4GB RAM 30% OFF
		// FOR LIFE $15.99 $11.19 /monthly", "EMERALD 8GB RAM ... $31.99 $22.39".
		// The discount lasts for life, so the lower figure is what a new customer
		// pays each month. The page opens on yearly billing (60% off), which
		// means paying a year up front, so it is not used here.
		billing: "Flat monthly price",
		id: "shockbyte",
		name: "Shockbyte",
		prices: {
			4096: { kind: "flat", monthlyCents: 1119 },
			8192: { kind: "flat", monthlyCents: 2239 },
		},
		source: "https://shockbyte.com/games/minecraft-server-hosting",
	},
];

/** What a month on `price` comes to in US cents with `onlineHours` online. */
export function rivalMonthlyCents(
	price: RivalPrice,
	onlineHours: number
): number {
	if (price.kind === "flat") {
		return price.monthlyCents;
	}
	const metered = Math.max(price.minimumMonthly, price.hourly * onlineHours);
	const billed =
		price.capMonthly === null ? metered : Math.min(price.capMonthly, metered);
	const rate = price.currency === "EUR" ? USD_PER_EUR : 1;
	return Math.round(billed * rate * 100);
}

/**
 * What a month on an Alchemy plan comes to: the cheaper of paying by the
 * hour and the flat monthly price, which is what a customer would pick.
 * Where the platform sells no hourly billing (`hourly` false, as on the
 * hosted service) it is always the flat monthly price.
 */
export function alchemyMonthly(
	plan: EstimatePlan,
	hoursPerDay: number,
	hoursPerMonth: number,
	minimumCents: number,
	hourly = true
): AlchemyMonth {
	const usage = usageEstimate(plan, hoursPerDay, hoursPerMonth, minimumCents);
	const { asleepHours, onlineHours, totalCents } = usage;
	return hourly && totalCents <= plan.monthlyCents
		? { asleepHours, cents: Math.round(totalCents), mode: "usage", onlineHours }
		: { asleepHours, cents: plan.monthlyCents, mode: "monthly", onlineHours };
}

export interface AlchemyMonth {
	asleepHours: number;
	cents: number;
	mode: "monthly" | "usage";
	onlineHours: number;
}

/**
 * How Alchemy's figure is worked out, in one line, as boat.dev shows its own
 * sum above its ranking: "91 hours online × $0.019 + 639 hours asleep ×
 * $0.003 = $3.65".
 */
export function alchemyMaths(
	plan: EstimatePlan,
	month: AlchemyMonth,
	minimumCents: number,
	hourly = true
): string {
	if (!hourly) {
		return `a flat ${formatCents(plan.monthlyCents)} a month, however much you play.`;
	}
	const online = Math.round(month.onlineHours);
	const asleep = Math.round(month.asleepHours);
	const metered =
		month.onlineHours * plan.hourlyCents +
		month.asleepHours * plan.asleepHourlyCents;
	if (month.mode === "monthly") {
		return `Paying by the hour would come to ${formatCents(metered)}, so the flat ${formatCents(plan.monthlyCents)} a month is the better buy.`;
	}
	const parts: string[] = [];
	if (online > 0) {
		parts.push(`${online} hours online × ${formatRate(plan.hourlyCents)}`);
	}
	if (asleep > 0) {
		parts.push(
			`${asleep} hours asleep × ${formatRate(plan.asleepHourlyCents)}`
		);
	}
	const sum = `${parts.join(" + ")} = ${formatCents(metered)}`;
	return metered < minimumCents
		? `${sum}, raised to the ${formatCents(minimumCents)} monthly minimum.`
		: `${sum}.`;
}

export interface CompareRow {
	billing: string;
	cents: number;
	id: string;
	isAlchemy: boolean;
	/** This host's price as a multiple of Alchemy's; 1 for Alchemy itself. */
	multiple: number;
	name: string;
	source: string | null;
}

/** Every host's month for the same play time, cheapest first. */
export function compareRows(
	alchemy: Pick<AlchemyMonth, "cents" | "mode">,
	size: CompareSize,
	hoursPerDay: number,
	hoursPerMonth: number
): CompareRow[] {
	const onlineHours = (hoursPerDay / 24) * hoursPerMonth;
	const rows: CompareRow[] = [
		{
			billing: alchemy.mode === "usage" ? "By the hour" : "Flat monthly price",
			cents: alchemy.cents,
			id: "alchemy",
			isAlchemy: true,
			multiple: 1,
			name: "Alchemy",
			source: null,
		},
		...RIVAL_HOSTS.map((host) => {
			const cents = rivalMonthlyCents(host.prices[size], onlineHours);
			return {
				billing: host.billing,
				cents,
				id: host.id,
				isAlchemy: false,
				multiple: alchemy.cents > 0 ? cents / alchemy.cents : 1,
				name: host.name,
				source: host.source,
			};
		}),
	];
	// Alchemy goes first among equals.
	return rows.sort(
		(a, b) => a.cents - b.cents || Number(b.isAlchemy) - Number(a.isAlchemy)
	);
}

/** "2.4x", "12x", or "0.6x" when the host costs less than Alchemy. */
export function multipleLabel(multiple: number): string {
	const rounded =
		multiple >= 10 ? Math.round(multiple) : Math.round(multiple * 10) / 10;
	return `${rounded}x`;
}

/** One honest sentence on where Alchemy lands among the hosts compared. */
export function compareVerdict(rows: readonly CompareRow[]): string {
	const place = rows.findIndex((row) => row.isAlchemy);
	const cheaper = rows.slice(0, place).map((row) => row.name);
	if (cheaper.length === 0) {
		return `Alchemy costs the least of the ${rows.length} at this much play.`;
	}
	if (cheaper.length === rows.length - 1) {
		return "Every host here costs less than Alchemy at this much play.";
	}
	const names =
		cheaper.length === 1
			? cheaper[0]
			: `${cheaper.slice(0, -1).join(", ")} and ${cheaper.at(-1)}`;
	const verb = cheaper.length === 1 ? "costs" : "cost";
	return `${names} ${verb} less than Alchemy at this much play.`;
}

/** Built in, on some plans or as an extra, or not offered as far as the host's pages say. */
export type Support = "no" | "partly" | "yes";

export interface CompareFeature {
	alchemy: Support;
	label: string;
	/** By rival id. A missing id means "no". */
	rivals: Readonly<Record<string, Support | { note: string }>>;
}

const PAY_BY_THE_HOUR = "Pay by the hour";

/**
 * What each host's own pages say on `COMPARED_ON`. "no" covers both "does
 * not offer it" and "its pages do not mention it"; the page says so.
 */
export const COMPARE_FEATURES: readonly CompareFeature[] = [
	{
		alchemy: "yes",
		label: PAY_BY_THE_HOUR,
		rivals: { exaroton: "yes", voxelrun: "yes" },
	},
	{
		alchemy: "yes",
		label: "Sleeps when nobody plays",
		rivals: { exaroton: "yes", voxelrun: "yes" },
	},
	{
		// Not on the hosted service: the owner wakes it, or a schedule does.
		alchemy: "no",
		label: "Wakes when a player joins",
		rivals: { exaroton: "yes", voxelrun: "yes" },
	},
	{
		alchemy: "yes",
		label: "Flat monthly price",
		rivals: { apex: "yes", bisect: "yes", shockbyte: "yes" },
	},
	{
		alchemy: "yes",
		label: "A machine of its own",
		// Apex's EX Series reserves CPU cores, which is not a whole machine.
		rivals: {},
	},
	{
		alchemy: "yes",
		label: "Games other than Minecraft",
		rivals: { apex: "yes", bisect: "yes", exaroton: "yes", shockbyte: "yes" },
	},
	{
		alchemy: "yes",
		label: "Open source",
		rivals: {},
	},
];

/**
 * The feature table for the platform's billing mode: where no hourly
 * billing is sold (`hourly` false, as on the hosted service), Alchemy gets
 * no tick for paying by the hour.
 */
export function compareFeatures(hourly: boolean): readonly CompareFeature[] {
	return hourly
		? COMPARE_FEATURES
		: COMPARE_FEATURES.map(
				(feature): CompareFeature =>
					feature.label === PAY_BY_THE_HOUR
						? { ...feature, alchemy: "no" }
						: feature
			);
}
