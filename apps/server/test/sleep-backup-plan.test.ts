import { describe, expect, test } from "bun:test";
import {
	AUTO_SLEEP_BACKUP_KEEP_LAST,
	AUTO_SLEEP_BACKUP_SCHEDULE_ID,
} from "@alchemy/shared/schedules";

import {
	autoBackupsToFree,
	autoBackupsToRotate,
	diskTooFull,
	sleepBackupBudgetMs,
	sleepBackupLeadMs,
	sleepBackupName,
} from "../src/services/sleep-backup-plan";
import {
	at,
	auto,
	backup,
	GIB,
	MIB,
	VM_CREATED_AT,
} from "./sleep-backup-fixtures";

describe("v8: billed-hour budget of the backup before sleep", () => {
	test("idle sleep 5 minutes before the hour leaves 2 min 26 s", () => {
		// Idle sleep is decided at minute 55, the job starts 4 s later: 296 s
		// to the hour end, 150 s kept for the shutdown.
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(55, 4))).toBe(146_000);
		// The second billed hour behaves the same way.
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(115, 4))).toBe(146_000);
	});

	test("early in the hour the budget is capped at 10 minutes", () => {
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(12))).toBe(600_000);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(0))).toBe(600_000);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(62))).toBe(600_000);
	});

	test("below 30 s there is no backup", () => {
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(57))).toBe(30_000);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(57, 31))).toBe(0);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(59, 59))).toBe(0);
		// Exactly on the hour: the next hour is already started (0 left).
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(60))).toBe(0);
	});

	test("an unknown or future VM start gives no budget", () => {
		expect(sleepBackupBudgetMs(null, at(12))).toBe(0);
		expect(sleepBackupBudgetMs(undefined, at(12))).toBe(0);
		expect(sleepBackupBudgetMs(new Date(Number.NaN), at(12))).toBe(0);
	});

	test("a Flex hour paid ahead starts in the future: the maximum fits", () => {
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(-1))).toBe(600_000);
	});

	test("the idle sleep's lead grows with the backup, up to 12 min 30 s", () => {
		// 1 GiB fits in the usual 5 minutes.
		expect(sleepBackupLeadMs(0)).toBeLessThan(300_000);
		expect(sleepBackupLeadMs(GIB)).toBeLessThan(300_000);
		expect(sleepBackupLeadMs(4 * GIB)).toBe(466_000);
		expect(sleepBackupLeadMs(10_915 * MIB)).toBe(750_000);
		expect(sleepBackupLeadMs(100 * GIB)).toBe(750_000);
	});

	test("the budget plus the shutdown reserve never passes the hour end", () => {
		for (let second = 0; second < 3600 * 3; second += 7) {
			const now = at(0, second);
			const budget = sleepBackupBudgetMs(VM_CREATED_AT, now);
			if (budget === 0) {
				continue;
			}
			const hourEnd = at(Math.ceil(second / 3600 || 1) * 60);
			expect(now + budget + 150_000).toBeLessThanOrEqual(hourEnd);
		}
	});

	test("names say when", () => {
		expect(sleepBackupName(Date.parse("2026-11-28T21:40:12Z"))).toBe(
			"Before sleep 2026-11-28 21:40 UTC"
		);
	});
});

describe("v8: rotation and slots", () => {
	test("rotation keeps the newest 3 automatic backups only", () => {
		const backups = [
			auto("a1", 100),
			auto("a2", 200),
			auto("a3", 300),
			auto("a4", 400),
			auto("a5", 500),
			backup({ createdAt: 50, id: "manual" }),
			backup({
				createdAt: 60,
				id: "sched",
				scheduleId: "64b7f0c2a1b2c3d4e5f60789",
			}),
			backup({
				createdAt: 70,
				id: "auto-failed",
				scheduleId: AUTO_SLEEP_BACKUP_SCHEDULE_ID,
				status: "failed",
			}),
		];
		expect(AUTO_SLEEP_BACKUP_KEEP_LAST).toBe(3);
		expect(autoBackupsToRotate(backups).map((b) => b.id)).toEqual(["a2", "a1"]);
	});

	test("one slot always stays free for the owner", () => {
		const manual = (n: number) =>
			Array.from({ length: n }, (_, i) =>
				backup({ createdAt: 1000 + i, id: `m${i}` })
			);
		// 17 used: the new one makes 18, 2 slots stay free.
		expect(autoBackupsToFree(manual(17))).toEqual([]);
		// 18 used: the new one would leave 1 free; still fine.
		expect(autoBackupsToFree(manual(18))).toEqual([]);
		// 19 used with automatic ones: the oldest automatic one goes first.
		expect(
			autoBackupsToFree([...manual(17), auto("a1", 1), auto("a2", 2)])?.map(
				(b) => b.id
			)
		).toEqual(["a1"]);
		// 19 used by the owner alone: nothing may be deleted, so no backup.
		expect(autoBackupsToFree(manual(19))).toBeNull();
		// Failed entries do not use a slot.
		expect(
			autoBackupsToFree([...manual(18), backup({ id: "f", status: "failed" })])
		).toEqual([]);
	});

	test("disk thresholds follow the agent's", () => {
		expect(
			diskTooFull({ diskTotalBytes: 100 * GIB, diskUsedBytes: 98 * GIB }, 0)
		).toBe("the disk is 98% full");
		// 10% of the Volume must stay free.
		expect(
			diskTooFull({ diskTotalBytes: 100 * GIB, diskUsedBytes: 91 * GIB }, 0)
		).toBe("there is not enough free disk space");
		// 1.2x the last backup when that is more.
		expect(
			diskTooFull(
				{ diskTotalBytes: 100 * GIB, diskUsedBytes: 80 * GIB },
				17 * GIB
			)
		).toBe("there is not enough free disk space");
		expect(
			diskTooFull(
				{ diskTotalBytes: 100 * GIB, diskUsedBytes: 80 * GIB },
				16 * GIB
			)
		).toBeNull();
		expect(diskTooFull(null, 0)).toBeNull();
	});
});
