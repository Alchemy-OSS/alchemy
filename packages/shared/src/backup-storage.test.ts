import { describe, expect, it } from "bun:test";

import type { AddonPrice } from "./addon-prices";
import {
	allowanceFull,
	BYTES_PER_GB,
	backupAllowance,
	backupStorageFullMessage,
	backupStorageMaxGb,
	backupStoragePayModes,
	backupUsage,
	includedBackupGb,
	lowestExtraGb,
	offsiteRoom,
	quantityChangeCents,
	SetBackupStorageQuantityInputSchema,
	UpdateBackupStorageInputSchema,
} from "./backup-storage";

/** A price row with an allowance (the real row's numbers are the owner's). */
const PRICED: AddonPrice = {
	limits: { includedGb: 10, maxGbPerServer: 100 },
	monthlyCents: 5,
	unit: "gb",
};
const UNSET: AddonPrice = { monthlyCents: 5, unit: "gb" };
const GB = BYTES_PER_GB;

describe("backup allowance", () => {
	it("adds the add-on GB on top of what the plan includes", () => {
		expect(
			backupAllowance({
				extraGb: 25,
				keptBackups: 10,
				price: PRICED,
				trial: false,
			})
		).toEqual({ extraGb: 25, includedGb: 10, keptBackups: 10, totalGb: 35 });
	});

	it("gives a trial server no allowance, whatever was stored", () => {
		expect(
			backupAllowance({
				extraGb: 25,
				keptBackups: 10,
				price: PRICED,
				trial: true,
			})
		).toEqual({ extraGb: 0, includedGb: 0, keptBackups: 0, totalGb: 0 });
	});

	it("leaves GB unlimited while the price file names no allowance", () => {
		expect(includedBackupGb(UNSET)).toBeNull();
		const allowance = backupAllowance({
			extraGb: 0,
			keptBackups: 3,
			price: UNSET,
			trial: false,
		});
		expect(allowance.totalGb).toBeNull();
		const usage = backupUsage([
			{ local: false, remote: true, sizeBytes: 500 * GB },
		]);
		expect(allowanceFull(allowance, usage)).toBe(false);
		expect(
			offsiteRoom({ allowance, freedBytes: 0, incomingBytes: 900 * GB, usage })
				.ok
		).toBe(true);
	});

	it("reads the per-server GB limit from the price row", () => {
		expect(backupStorageMaxGb(PRICED)).toBe(100);
		expect(backupStorageMaxGb(UNSET)).toBeNull();
	});
});

describe("usage sum", () => {
	it("counts local and offsite copies apart, a backup in both places on both sides", () => {
		expect(
			backupUsage([
				{ local: true, remote: false, sizeBytes: 2 * GB },
				{ local: true, remote: true, sizeBytes: 3 * GB },
				{ local: false, remote: true, sizeBytes: 4 * GB },
				{ local: false, remote: false, sizeBytes: 9 * GB },
			])
		).toEqual({
			local: { bytes: 5 * GB, count: 2 },
			offsite: { bytes: 7 * GB, count: 2 },
		});
	});
});

describe("lowest add-on GB (Security B4)", () => {
	const offsite = (gb: number) => ({ offsite: { bytes: gb * GB, count: 1 } });

	it("is what the copies use beyond the plan's GB, rounded up to whole GB", () => {
		expect(lowestExtraGb({ includedGb: 10 }, offsite(25))).toBe(15);
		expect(lowestExtraGb({ includedGb: 10 }, offsite(24.2))).toBe(15);
		expect(lowestExtraGb({ includedGb: 10 }, offsite(8))).toBe(0);
	});

	it("does not hold anything back while GB are not limited", () => {
		expect(lowestExtraGb({ includedGb: null }, offsite(500))).toBe(0);
	});
});

describe("offsite room", () => {
	const allowance = backupAllowance({
		extraGb: 0,
		keptBackups: 10,
		price: PRICED,
		trial: false,
	});
	const usage = backupUsage([
		{ local: true, remote: true, sizeBytes: 8 * GB },
		{ local: true, remote: false, sizeBytes: 50 * GB },
	]);

	it("refuses a copy that would go over the allowance, with the numbers", () => {
		const room = offsiteRoom({
			allowance,
			freedBytes: 0,
			incomingBytes: 3 * GB,
			usage,
		});
		expect(room).toEqual({
			allowedBytes: 10 * GB,
			neededBytes: 11 * GB,
			ok: false,
		});
		if (!room.ok) {
			expect(backupStorageFullMessage(room)).toBe(
				"Backup space is full: this copy needs 11 GB of your 10 GB. Local backups keep working. Get more backup space or remove an offsite copy."
			);
		}
	});

	it("lets a copy in when the copies it replaces make room", () => {
		expect(
			offsiteRoom({
				allowance,
				freedBytes: 8 * GB,
				incomingBytes: 3 * GB,
				usage,
			}).ok
		).toBe(true);
	});

	it("does not count local backups against the allowance", () => {
		expect(allowanceFull(allowance, usage)).toBe(false);
		expect(
			offsiteRoom({ allowance, freedBytes: 0, incomingBytes: 2 * GB, usage }).ok
		).toBe(true);
	});

	it("is full once the offsite copies reach the allowance", () => {
		const fullUsage = backupUsage([
			{ local: false, remote: true, sizeBytes: 10 * GB },
		]);
		expect(allowanceFull(allowance, fullUsage)).toBe(true);
	});
});

describe("quantity change billing (credits)", () => {
	// A 30-day paid month, so one minute is 1 / 43200 of it.
	const periodStart = new Date("2026-11-01T00:00:00Z");
	const periodEnd = new Date("2026-12-01T00:00:00Z");
	const base = { centsPerGbMonth: 5, periodEnd, periodStart };

	it("charges more GB for the minutes left from the minute they apply", () => {
		expect(
			quantityChangeCents({
				...base,
				fromGb: 10,
				now: new Date("2026-11-16T00:00:00Z"),
				toGb: 110,
			})
		).toBe(250);
	});

	it("refunds fewer GB the same way", () => {
		expect(
			quantityChangeCents({
				...base,
				fromGb: 110,
				now: new Date("2026-11-16T00:00:00Z"),
				toGb: 10,
			})
		).toBe(-250);
	});

	it("counts the minute of the change as used at the new quantity", () => {
		const minuteMs = 60_000;
		const total = (periodEnd.getTime() - periodStart.getTime()) / minuteMs;
		// 1 GB more at one cent a minute with 30.5 seconds left: one whole minute is billed.
		const lastMinute = quantityChangeCents({
			...base,
			centsPerGbMonth: total,
			fromGb: 0,
			now: new Date(periodEnd.getTime() - 30_500),
			toGb: 1,
		});
		expect(lastMinute).toBe(1);
	});

	it("rounds a charge up and a refund down to whole cents", () => {
		const twoDaysLeft = new Date("2026-11-29T00:00:00Z");
		// 1 GB for 2 of 30 days at 5 cents a month is a third of a cent.
		expect(
			quantityChangeCents({ ...base, fromGb: 10, now: twoDaysLeft, toGb: 11 })
		).toBe(1);
		expect(
			quantityChangeCents({ ...base, fromGb: 11, now: twoDaysLeft, toGb: 10 })
		).toBe(0);
	});

	it("charges a whole month at the start of the period and nothing after it", () => {
		expect(
			quantityChangeCents({ ...base, fromGb: 0, now: periodStart, toGb: 20 })
		).toBe(100);
		expect(
			quantityChangeCents({ ...base, fromGb: 0, now: periodEnd, toGb: 20 })
		).toBe(0);
	});
});

describe("ways to pay", () => {
	it("follows the platform's billing mode", () => {
		expect(backupStoragePayModes("usage")).toEqual(["plan", "credits"]);
		expect(backupStoragePayModes("subscription")).toEqual(["credits"]);
		expect(backupStoragePayModes("disabled")).toEqual([]);
	});
});

describe("inputs", () => {
	it("refuses a negative or fractional quantity and one above the price file's limit", () => {
		expect(
			SetBackupStorageQuantityInputSchema.safeParse({ gb: -1 }).success
		).toBe(false);
		expect(
			SetBackupStorageQuantityInputSchema.safeParse({ gb: 1.5 }).success
		).toBe(false);
		const max = backupStorageMaxGb();
		if (max !== null) {
			expect(
				SetBackupStorageQuantityInputSchema.safeParse({ gb: max + 1 }).success
			).toBe(false);
		}
		expect(
			SetBackupStorageQuantityInputSchema.safeParse({ gb: 0 }).success
		).toBe(true);
	});

	it("refuses a settings change that changes nothing", () => {
		expect(UpdateBackupStorageInputSchema.safeParse({}).success).toBe(false);
		expect(
			UpdateBackupStorageInputSchema.safeParse({ autoOffsite: false }).success
		).toBe(true);
	});
});
