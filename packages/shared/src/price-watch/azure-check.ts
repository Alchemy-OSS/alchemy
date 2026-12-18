import { z } from "zod";

import {
	AZURE_ON_STARTUP_CREDIT,
	AZURE_VM_HOURLY_USD,
	type AzureViolation,
	type AzureVmHourlyPrices,
	azurePlanChecks,
	azureViolations,
} from "../azure-costs";
import type { AzureLocationId } from "../locations";
import { PRICE_ZONE_LIST } from "../plans";
import type { PriceBook } from "../price-book";
import type { AzureVmPriceRead } from "./azure-retail";
import type { AzurePriceCheckStatus, AzurePriceWatchSummary } from "./dto";
import type { FetchOutcome } from "./evaluate";
import { STALE_AFTER_MS } from "./evaluate";
import { bookPlans, planUnit } from "./items";

/**
 * The Azure check of the price watch, as a pure function: the live Azure
 * VM prices (Retail Prices API), the price book and the previous check
 * in; every sellable plan costed in every Azure region of its price zone
 * at those prices, the ones below a floor (`azureViolations`: the monthly
 * cap after fees, the running and sleeping hourly rates gross) and the
 * alerts to send out.
 *
 * Read-only: it never changes a price, publishes a price book or pauses a
 * sale. Disk and IP costs stay the committed list prices of
 * `azure-costs.ts`; only the VM prices are read live. A failed read keeps
 * the last good prices (stale after {@link STALE_AFTER_MS}).
 */

export const AzurePriceChangeSchema = z.object({
	/** The committed list price, USD per hour (null: none committed). */
	listUsd: z.number().nullable(),
	liveUsd: z.number(),
	region: z.string(),
	size: z.string(),
});
export type AzurePriceChange = z.infer<typeof AzurePriceChangeSchema>;

const ViolationSchema = z.object({
	margin: z.number(),
	metric: z.enum([
		"monthly_cap",
		"running_hourly_gross",
		"hibernated_hourly_gross",
	]),
	minimum: z.number(),
	planId: z.string(),
	region: z.string(),
	zone: z.string(),
});

/** One check as stored (dates coerced, so a record read back from MongoDB parses). */
export const AzureCheckRecordSchema = z.object({
	/** The price book version the margins were computed at. */
	bookVersion: z.number(),
	/** Live prices that differ from the committed list prices. */
	changes: z.array(AzurePriceChangeSchema),
	checkedAt: z.coerce.date(),
	error: z.string().nullable(),
	/** Plan units below a floor in at least one region. */
	flagged: z.array(z.string()),
	missing: z.array(z.string()),
	/** When `prices` were read (the last good read). */
	pricedAt: z.coerce.date().nullable(),
	prices: z.record(z.string(), z.record(z.string(), z.number())),
	regions: z.array(z.string()),
	sizes: z.array(z.string()),
	status: z.enum(["ok", "below_floor", "stale", "fetch_failed"]),
	violations: z.array(ViolationSchema),
});
export type AzureCheckRecord = z.infer<typeof AzureCheckRecordSchema>;

export interface AzureCheckAlert {
	key: string;
	message: string;
	title: string;
}

/** `zone:plan:region:metric`, the identity of a violation across checks. */
export const violationKey = (violation: {
	metric: string;
	planId: string;
	region: string;
	zone: string;
}): string =>
	`${violation.zone}:${violation.planId}:${violation.region}:${violation.metric}`;

const percent = (value: number): string =>
	Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "n/a";

function priceChanges(prices: AzureVmHourlyPrices): AzurePriceChange[] {
	return Object.entries(prices).flatMap(([size, regions]) =>
		Object.entries(regions).flatMap(([region, liveUsd]) => {
			const listUsd =
				AZURE_VM_HOURLY_USD[size]?.[region as AzureLocationId] ?? null;
			return liveUsd === undefined || listUsd === liveUsd
				? []
				: [{ listUsd, liveUsd, region, size }];
		})
	);
}

function statusOf(input: {
	error: string | null;
	now: Date;
	pricedAt: Date | null;
	violations: number;
}): AzureCheckRecord["status"] {
	if (input.violations > 0) {
		return "below_floor";
	}
	if (input.error === null) {
		return "ok";
	}
	const stale =
		input.pricedAt !== null &&
		input.now.getTime() - input.pricedAt.getTime() > STALE_AFTER_MS;
	return stale ? "stale" : "fetch_failed";
}

const missingError = (missing: readonly string[]): string | null =>
	missing.length === 0
		? null
		: `No Linux pay-as-you-go price for ${missing.join(", ")}`;

/** Widened to boolean so the note follows the constant if the credit ends. */
const ON_STARTUP_CREDIT: boolean = AZURE_ON_STARTUP_CREDIT;

function alertsOf(
	record: AzureCheckRecord,
	previous: AzureCheckRecord | null
): AzureCheckAlert[] {
	const alerts: AzureCheckAlert[] = [];
	const before = new Set((previous?.violations ?? []).map(violationKey));
	const fresh = record.violations.filter(
		(violation) => !before.has(violationKey(violation))
	);
	if (fresh.length > 0) {
		const lines = fresh.map(
			(v) =>
				`${v.zone}: ${v.planId} ${v.metric} in ${v.region} (${percent(v.margin)} < ${percent(v.minimum)})`
		);
		const credit = ON_STARTUP_CREDIT
			? "\n\nThe Azure bill is paid from startup credit today, so these lose money only once the credit ends."
			: "";
		alerts.push({
			key: `price_watch:azure:below_floor:${record.checkedAt.toISOString()}`,
			message: `At live Azure list prices, ${fresh.length} plan price(s) fell below their margin floor:\n${lines.join("\n")}\n\nNothing was changed: the price watch only reports. Raise the prices or change the plan sizes by hand.${credit}`,
			title: "Azure prices: plans below the margin floor",
		});
	}
	if (record.status === "stale" && previous?.status !== "stale") {
		alerts.push({
			key: `price_watch:azure:stale:${record.checkedAt.toISOString()}`,
			message: `Azure prices could not be read for over a day (${record.error ?? "unknown error"}). The last good prices stay in use.`,
			title: "Azure price check is stale",
		});
	}
	return alerts;
}

/**
 * One Azure check. `read: null` re-costs the previous check's prices at
 * `book` without a read (as a failed read does, without the error).
 */
export function evaluateAzureCheck(input: {
	book: PriceBook;
	now: Date;
	previous: AzureCheckRecord | null;
	read: FetchOutcome<AzureVmPriceRead> | null;
	regions: readonly string[];
	sizes: readonly string[];
}): { alerts: AzureCheckAlert[]; record: AzureCheckRecord } {
	const { now, previous, read } = input;
	const good = read?.ok ? read.value : null;
	const prices: AzureVmHourlyPrices = good?.prices ?? previous?.prices ?? {};
	const missing = good?.missing ?? previous?.missing ?? [];
	const pricedAt = good ? now : (previous?.pricedAt ?? null);
	const error =
		read && !read.ok ? read.error : missingError(good ? missing : []);
	const violations: AzureViolation[] = azureViolations(
		azurePlanChecks(bookPlans(input.book), PRICE_ZONE_LIST, prices)
	);
	const flagged = [
		...new Set(violations.map((v) => planUnit(v.planId, v.zone))),
	].sort();
	const record: AzureCheckRecord = {
		bookVersion: input.book.version,
		changes: priceChanges(prices),
		checkedAt: now,
		error,
		flagged,
		missing,
		pricedAt,
		prices: prices as AzureCheckRecord["prices"],
		regions: [...input.regions],
		sizes: [...input.sizes],
		status: statusOf({ error, now, pricedAt, violations: violations.length }),
		violations,
	};
	return { alerts: alertsOf(record, previous), record };
}

/** The `/health` view of the last check (null: none yet). */
export function azureCheckSummary(
	record: AzureCheckRecord | null,
	watch: { regions: readonly string[]; sizes: readonly string[] }
): AzurePriceWatchSummary {
	const status: AzurePriceCheckStatus = record?.status ?? "not_run";
	return {
		belowFloor: record?.violations.length ?? 0,
		changed: record?.changes.length ?? 0,
		checkedAt: record ? record.checkedAt.toISOString() : null,
		error: record?.error ?? null,
		flagged: record?.flagged ?? [],
		pricedAt: record?.pricedAt ? record.pricedAt.toISOString() : null,
		regions: [...(record?.regions ?? watch.regions)],
		sizes: [...(record?.sizes ?? watch.sizes)],
		startupCredit: AZURE_ON_STARTUP_CREDIT,
		status,
	};
}
