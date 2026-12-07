import { z } from "zod";
import { type AddonPayWith, AddonPayWithSchema } from "./addon-catalog";
import { type AddonPrice, addonPrice } from "./addon-prices";
import { BackupRetentionRuleSchema } from "./backup-retention";
import { OffsiteBackupSummarySchema } from "./backups-offsite";
import type { BillingMode } from "./billing-mode";

/**
 * Extra backup storage (add-on `backup-storage`, sold per GB a month like
 * extra storage) and the backup allowance every paid plan includes.
 *
 * The allowance has two parts: GB of offsite copies (price file,
 * `ADDON_PRICES["backup-storage"].limits.includedGb`) and the number of
 * kept offsite backups (`Plan.backupSlots`). The add-on adds GB on top.
 * Offsite copies are part of the allowance: scheduled backups are copied
 * offsite automatically, the retention rule (`./backup-retention`)
 * removes older copies, and a copy that does not fit is refused while
 * local backups keep working.
 *
 * Until the price file names `includedGb`, the GB are not limited (copies
 * are limited by the kept backups only, as before) and the add-on is not
 * offered: nothing is sold that is not measured.
 *
 *   GET   /api/servers/:id/backup-storage                     -> BackupStorageDto              [backups]
 *   PATCH /api/servers/:id/backup-storage                     UpdateBackupStorageInput -> BackupStorageDto [settings]
 *   PATCH /api/servers/:id/backup-storage/quantity            SetBackupStorageQuantityInput -> BackupStorageQuantityResponse [settings, billing]
 *   PATCH /api/servers/:id/backup-storage/backups/:backupId   KeepBackupInput -> BackupStorageDto [backups]
 *
 * Refusals: 409 `addon_not_offered` (trial server, or the platform does
 * not sell it), 409 `backup_storage_full` (an offsite copy that does not
 * fit), 400 for a rule or quantity the plan does not allow.
 */

/** Fixed catalog id (billing meters filter on it: never rename). */
export const BACKUP_STORAGE_ADDON_ID = "backup-storage";

/** Bytes in one GB as the panel counts disk sizes (GiB). */
export const BYTES_PER_GB = 1024 ** 3;

/** The price row (from the one price file). */
export function backupStoragePrice(): AddonPrice {
	const price = addonPrice(BACKUP_STORAGE_ADDON_ID);
	if (!price) {
		throw new Error("The price file has no backup-storage row");
	}
	return price;
}

/**
 * GB of offsite copies every paid plan includes, or null while the price
 * file does not name it (GB not limited, add-on not offered).
 */
export function includedBackupGb(
	price: AddonPrice = backupStoragePrice()
): number | null {
	const value = price.limits?.includedGb;
	return typeof value === "number" && Number.isFinite(value) && value >= 0
		? Math.floor(value)
		: null;
}

/** Most add-on GB one server may buy (price file), or null without a limit. */
export function backupStorageMaxGb(
	price: AddonPrice = backupStoragePrice()
): number | null {
	const value = price.limits?.maxGbPerServer;
	return typeof value === "number" && Number.isFinite(value)
		? Math.floor(value)
		: null;
}

export interface BackupAllowance {
	/** Add-on GB bought on top. */
	extraGb: number;
	/** GB the plan includes; null: GB not limited yet. */
	includedGb: number | null;
	/** Kept offsite backups (`Plan.backupSlots`; 0 on a trial server). */
	keptBackups: number;
	/** `includedGb + extraGb`; null when GB are not limited. */
	totalGb: number | null;
}

/** A server's allowance: plan part plus add-on GB (trial servers have none). */
export function backupAllowance(input: {
	extraGb: number;
	keptBackups: number;
	price?: AddonPrice;
	trial: boolean;
}): BackupAllowance {
	if (input.trial) {
		return { extraGb: 0, includedGb: 0, keptBackups: 0, totalGb: 0 };
	}
	const includedGb = includedBackupGb(input.price ?? backupStoragePrice());
	const extraGb = Math.max(0, Math.floor(input.extraGb));
	return {
		extraGb,
		includedGb,
		keptBackups: Math.max(0, input.keptBackups),
		totalGb: includedGb === null ? null : includedGb + extraGb,
	};
}

/** One backup as the usage sum counts it. */
export interface BackupUsageEntry {
	/** A copy is on the server's data disk. */
	local: boolean;
	/** A finished offsite copy exists. */
	remote: boolean;
	sizeBytes: number;
}

export interface BackupUsageSide {
	bytes: number;
	count: number;
}

export interface BackupUsage {
	/** Backups on the server's own data disk (they use the disk, not the allowance). */
	local: BackupUsageSide;
	/** Offsite copies (they use the allowance). */
	offsite: BackupUsageSide;
}

/** Sums backups by where they are; a backup in both places counts on both sides. */
export function backupUsage(entries: readonly BackupUsageEntry[]): BackupUsage {
	const usage: BackupUsage = {
		local: { bytes: 0, count: 0 },
		offsite: { bytes: 0, count: 0 },
	};
	for (const entry of entries) {
		const bytes = Math.max(0, entry.sizeBytes);
		if (entry.local) {
			usage.local.bytes += bytes;
			usage.local.count += 1;
		}
		if (entry.remote) {
			usage.offsite.bytes += bytes;
			usage.offsite.count += 1;
		}
	}
	return usage;
}

/** Bytes the allowance holds, or null when GB are not limited. */
export function allowanceBytes(allowance: BackupAllowance): number | null {
	return allowance.totalGb === null ? null : allowance.totalGb * BYTES_PER_GB;
}

/** Whether the offsite side has no room left at all. */
export function allowanceFull(
	allowance: BackupAllowance,
	usage: BackupUsage
): boolean {
	const allowed = allowanceBytes(allowance);
	return allowed !== null && usage.offsite.bytes >= allowed;
}

export type OffsiteRoom =
	| { ok: true }
	| {
			/** Bytes the allowance holds. */
			allowedBytes: number;
			/** Offsite bytes after the copy (and after the copies it replaces). */
			neededBytes: number;
			ok: false;
	  };

/**
 * Whether one more offsite copy of `incomingBytes` fits, counting the
 * copies it replaces (`freedBytes`, removed only after it completes).
 */
export function offsiteRoom(input: {
	allowance: BackupAllowance;
	freedBytes: number;
	incomingBytes: number;
	usage: BackupUsage;
}): OffsiteRoom {
	const allowed = allowanceBytes(input.allowance);
	if (allowed === null) {
		return { ok: true };
	}
	const needed =
		input.usage.offsite.bytes -
		Math.max(0, input.freedBytes) +
		Math.max(0, input.incomingBytes);
	return needed <= allowed
		? { ok: true }
		: { allowedBytes: allowed, neededBytes: needed, ok: false };
}

/** GB with one decimal for messages ("2.4 GB"); whole numbers without one. */
export function formatBackupGb(bytes: number): string {
	const gb = Math.max(0, bytes) / BYTES_PER_GB;
	const rounded = Math.round(gb * 10) / 10;
	return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)} GB`;
}

/** The plain reason of a refused copy (API error and activity text). */
export function backupStorageFullMessage(
	room: Extract<OffsiteRoom, { ok: false }>
): string {
	return `Backup space is full: this copy needs ${formatBackupGb(room.neededBytes)} of your ${formatBackupGb(room.allowedBytes)}. Local backups keep working. Get more backup space or remove an offsite copy.`;
}

/**
 * The fewest add-on GB that still hold the offsite copies there are now
 * (Security B4): lowering the GB below that is refused, so nobody is
 * refunded for space their copies keep using. 0 while GB are not limited.
 */
export function lowestExtraGb(
	allowance: Pick<BackupAllowance, "includedGb">,
	usage: Pick<BackupUsage, "offsite">
): number {
	if (allowance.includedGb === null) {
		return 0;
	}
	const usedGb = Math.ceil(Math.max(0, usage.offsite.bytes) / BYTES_PER_GB);
	return Math.max(0, usedGb - allowance.includedGb);
}

/** Why the add-on GB cannot go as low as asked (API error and panel text). */
export function backupStorageInUseMessage(
	lowest: number,
	usage: Pick<BackupUsage, "offsite">
): string {
	return `Your offsite copies use ${formatBackupGb(usage.offsite.bytes)}, so the extra backup space can go down to ${lowest} GB at the lowest. Remove offsite copies first to go lower.`;
}

const MINUTE_MS = 60_000;

/**
 * Credits to charge (positive) or refund (negative) when the add-on GB
 * change from `fromGb` to `toGb` at `now`, inside a paid month from
 * `periodStart` to `periodEnd`. The change bills from the minute it
 * applies: the minute of the change counts as used at the new quantity.
 * A charge rounds up to the next whole cent and a refund down (verify-A:
 * a small change late in the month is never free).
 */
export function quantityChangeCents(input: {
	centsPerGbMonth: number;
	fromGb: number;
	now: Date;
	periodEnd: Date;
	periodStart: Date;
	toGb: number;
}): number {
	const start = input.periodStart.getTime();
	const end = input.periodEnd.getTime();
	const now = Math.max(input.now.getTime(), start);
	if (end <= start || now >= end || input.toGb === input.fromGb) {
		return 0;
	}
	const totalMinutes = (end - start) / MINUTE_MS;
	const remainingMinutes = Math.min(
		totalMinutes,
		Math.ceil((end - now) / MINUTE_MS)
	);
	const raw =
		((input.toGb - input.fromGb) * input.centsPerGbMonth * remainingMinutes) /
		totalMinutes;
	return raw > 0 ? Math.ceil(raw) : 0 - Math.floor(-raw);
}

// ---------------------------------------------------------------------------
// Paying
// ---------------------------------------------------------------------------

/** `BILLING_MODE` of the platform. */

/**
 * Ways the add-on can be paid on this platform: with the plan only under
 * usage billing (the meter bills GB per minute; subscription billing has
 * no per-GB product), with credits under both. Billing off: none, the GB
 * are stored and nothing is charged.
 */
export function backupStoragePayModes(
	billingMode: BillingMode
): AddonPayWith[] {
	if (billingMode === "disabled") {
		return [];
	}
	return billingMode === "usage" ? ["plan", "credits"] : ["credits"];
}

// ---------------------------------------------------------------------------
// REST DTOs
// ---------------------------------------------------------------------------

const Count = z.number().int().min(0);

const BackupUsageSideSchema = z.object({ bytes: Count, count: Count });

export const BackupStorageAllowanceSchema = z.object({
	extraGb: Count,
	/** Null while the GB are not limited (see the module comment). */
	includedGb: Count.nullable(),
	keptBackups: Count,
	totalGb: Count.nullable(),
});

/** Why the add-on cannot be bought or changed on this server right now. */
export const BackupStorageUnavailableSchema = z.enum([
	/** Trial servers never get an add-on. */
	"trial",
	/** The platform does not sell it (catalog status or no GB allowance yet). */
	"not_offered",
]);

export const BackupStorageAddonSchema = z.object({
	available: z.boolean(),
	/** Price per GB a month in cents (from the price file). */
	centsPerGbMonth: z.number().min(0),
	maxGb: Count.nullable(),
	/** Ways open now; empty when billing is off (nothing is charged). */
	payModes: z.array(AddonPayWithSchema),
	/** How the current add-on GB are paid; null without add-on GB or with billing off. */
	payWith: AddonPayWithSchema.nullable(),
	reason: BackupStorageUnavailableSchema.nullable(),
});

export type BackupStorageAddon = z.infer<typeof BackupStorageAddonSchema>;

export const BackupStorageDtoSchema = z.object({
	/**
	 * Buying extra GB (add-on `backup-storage`); absent while the add-on is
	 * not released (`@alchemy/shared/release`).
	 */
	addon: BackupStorageAddonSchema.optional(),
	allowance: BackupStorageAllowanceSchema,
	/** Scheduled backups are copied offsite automatically. */
	autoOffsite: z.boolean(),
	/** The offsite side has no room left (the next copy is refused). */
	full: z.boolean(),
	/** Backups marked "keep": the retention rule never removes them. */
	keptBackupIds: z.array(z.string()),
	/** Whether offsite copies work here (bucket, agent, plan), as in `GET /backups`. */
	offsite: OffsiteBackupSummarySchema.pick({ enabled: true, reason: true }),
	retention: BackupRetentionRuleSchema,
	/** Days an offsite copy lives on this plan (0: until it is removed). */
	retentionDays: Count,
	/** Offsite copies the rule would remove after the next copy, newest first. */
	retentionWouldRemove: z.array(z.string()),
	usage: z.object({
		local: BackupUsageSideSchema,
		offsite: BackupUsageSideSchema,
	}),
});
export type BackupStorageDto = z.infer<typeof BackupStorageDtoSchema>;

export const UpdateBackupStorageInputSchema = z
	.object({
		autoOffsite: z.boolean().optional(),
		retention: BackupRetentionRuleSchema.optional(),
	})
	.refine(
		(input) => input.autoOffsite !== undefined || input.retention !== undefined,
		{ message: "Nothing to change" }
	);
export type UpdateBackupStorageInput = z.infer<
	typeof UpdateBackupStorageInputSchema
>;

export const SetBackupStorageQuantityInputSchema = z.object({
	/** Add-on GB on top of the plan (0 removes the add-on). */
	gb: z
		.number()
		.int()
		.min(0)
		.max(backupStorageMaxGb() ?? Number.MAX_SAFE_INTEGER),
	/** Needed when billing is on and the server has no add-on GB yet. */
	payWith: AddonPayWithSchema.optional(),
});
export type SetBackupStorageQuantityInput = z.infer<
	typeof SetBackupStorageQuantityInputSchema
>;

export const BackupStorageQuantityResponseSchema = z.object({
	/** Credits charged now (credits only). */
	chargedCents: Count,
	/** Credits refunded now (credits only). */
	refundedCents: Count,
	storage: BackupStorageDtoSchema,
});
export type BackupStorageQuantityResponse = z.infer<
	typeof BackupStorageQuantityResponseSchema
>;

export const KeepBackupInputSchema = z.object({ keep: z.boolean() });
export type KeepBackupInput = z.infer<typeof KeepBackupInputSchema>;
