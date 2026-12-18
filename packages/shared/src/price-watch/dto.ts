import { z } from "zod";

import { PriceBookSchema } from "../price-book";

/**
 * Price watch API shapes: the short summary in `/health` and the operator
 * view (`GET /api/admin/price-watch`, also under `/internal/admin/v1`).
 * Neither carries a token or a raw Hetzner response.
 */

export const PriceWatchStatusSchema = z.enum([
	"ok",
	"paused",
	"suspect",
	"stale",
	"fetch_failed",
	"not_applicable",
	"not_run",
	/** Azure check: a plan's margin is below its floor at live Azure prices (nothing is paused). */
	"below_floor",
]);
export type PriceWatchStatusDto = z.infer<typeof PriceWatchStatusSchema>;

export const AzurePriceCheckStatusSchema = z.enum([
	"ok",
	"below_floor",
	"stale",
	"fetch_failed",
	"not_run",
]);
export type AzurePriceCheckStatus = z.infer<typeof AzurePriceCheckStatusSchema>;

/**
 * The Azure check of the price watch (read-only): live Azure VM list
 * prices against the price book. It never changes a price or pauses a
 * sale; a plan below its floor is reported and alerted.
 */
export const AzurePriceWatchSummarySchema = z.object({
	/** Plan, region and margin kinds below their floor at the last good prices. */
	belowFloor: z.number().int(),
	/** VM prices that differ from the committed list prices (`azure-costs.ts`). */
	changed: z.number().int(),
	/** ISO time of the last check (also a failed one); null before the first. */
	checkedAt: z.string().nullable(),
	/** Why the last read failed or came back incomplete; null when it did not. */
	error: z.string().nullable(),
	/** Plan units below a floor in at least one region (`plan:spark:eu`). */
	flagged: z.array(z.string()),
	/** ISO time of the last good read of Azure prices. */
	pricedAt: z.string().nullable(),
	/** Azure regions checked. */
	regions: z.array(z.string()),
	/** Azure VM sizes checked (the sizes plans run on). */
	sizes: z.array(z.string()),
	/** The Azure bill is paid from startup credit (`AZURE_ON_STARTUP_CREDIT`). */
	startupCredit: z.boolean(),
	status: AzurePriceCheckStatusSchema,
});
export type AzurePriceWatchSummary = z.infer<
	typeof AzurePriceWatchSummarySchema
>;

/** `/health` `priceWatch`: last check, status and what is paused. */
export const PriceWatchSummarySchema = z.object({
	/** The Azure price check; absent where it does not run. */
	azure: AzurePriceWatchSummarySchema.optional(),
	/** The live price book version (0 = the static seed). */
	bookVersion: z.number().int().min(0),
	/**
	 * ISO time of the last run; null before the first. Where the Hetzner
	 * watch does not apply, the last Azure check.
	 */
	checkedAt: z.string().nullable(),
	/** Paused units (`plan:spark:eu`, `addon:static-ip`). */
	paused: z.array(z.string()),
	/** A newer version waiting for Polar (null when none). */
	pendingVersion: z.number().int().nullable(),
	status: PriceWatchStatusSchema,
});
export type PriceWatchSummary = z.infer<typeof PriceWatchSummarySchema>;

export const PriceWatchItemSchema = z.object({
	costCents: z.number(),
	field: z.string(),
	/**
	 * The margin below which the item pauses its unit: 2% after every fee
	 * for a monthly cap, 10% gross otherwise (absent on items stored before
	 * pricing v3: 10%).
	 */
	floor: z.number().optional(),
	id: z.string(),
	key: z.string(),
	kind: z.enum(["plan", "addon"]),
	margin: z.number(),
	/** Whether its unit is paused for new sales. */
	paused: z.boolean(),
	priceCents: z.number(),
	sellable: z.boolean(),
	unit: z.string(),
	zone: z.string().nullable(),
});
export type PriceWatchItem = z.infer<typeof PriceWatchItemSchema>;

export const PriceBookVersionSchema = z.object({
	book: PriceBookSchema,
	changes: z.array(
		z.object({
			field: z.string(),
			id: z.string(),
			kind: z.enum(["plan", "addon"]),
			newCents: z.number(),
			oldCents: z.number(),
		})
	),
	noticesSent: z.number().int(),
	polar: z.object({
		attempts: z.number().int(),
		lastError: z.string().nullable(),
		status: z.enum(["pending", "live", "superseded"]),
		syncedAt: z.string().nullable(),
	}),
});
export type PriceBookVersionDto = z.infer<typeof PriceBookVersionSchema>;

/** The operator view: every item's cost, price and margin, and what is paused. */
export const PriceWatchAdminSchema = z.object({
	acceptedAt: z.string().nullable(),
	fetchError: z.string().nullable(),
	fx: z.object({
		aboveBuffer: z.boolean(),
		buffered: z.number(),
		date: z.string().nullable(),
		error: z.string().nullable(),
		live: z.number().nullable(),
		used: z.number(),
	}),
	items: z.array(PriceWatchItemSchema),
	/** Price notices of existing subscriptions by status. */
	notices: z.record(z.string(), z.number().int()),
	pending: PriceBookVersionSchema.nullable(),
	problems: z.array(z.string()),
	summary: PriceWatchSummarySchema,
	versions: z.array(PriceBookVersionSchema),
});
export type PriceWatchAdmin = z.infer<typeof PriceWatchAdminSchema>;
