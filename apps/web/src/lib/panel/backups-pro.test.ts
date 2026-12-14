import { describe, expect, test } from "bun:test";

import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";

import {
	ariaSort,
	backupCountLabel,
	backupSortParam,
	backupTotals,
	bulkDeletePlan,
	bulkDeleteResultText,
	canDeleteBackup,
	createPageKeys,
	DEFAULT_BACKUP_SORT,
	filterBackups,
	nextBackupSort,
	parseBackupSort,
	pruneSelection,
	restoreImpact,
	selectAllState,
	sortBackupsBy,
	spanInWords,
	toggleSelected,
} from "./backups-pro";

function backup(
	id: string,
	patch: Partial<BackupRecordDto> = {}
): BackupRecordDto {
	return {
		createdAt: "2026-11-20T10:00:00.000Z",
		createdBy: null,
		error: null,
		id,
		localVerifiedAt: null,
		location: "local",
		name: id,
		remote: null,
		scheduleId: null,
		sha256: null,
		sizeBytes: 100,
		status: "ready",
		...patch,
	};
}

const ids = (list: readonly BackupRecordDto[]) => list.map((b) => b.id);

describe("backups: sort", () => {
	const list = [
		backup("a", {
			createdAt: "2026-11-01T00:00:00.000Z",
			name: "world 10",
			sizeBytes: 5,
		}),
		backup("b", {
			createdAt: "2026-11-03T00:00:00.000Z",
			name: "World 2",
			sizeBytes: 50,
		}),
		backup("c", {
			createdAt: "2026-11-02T00:00:00.000Z",
			name: "alpha",
			sizeBytes: 50,
		}),
	];

	test("the default is newest first", () => {
		expect(ids(sortBackupsBy(list, DEFAULT_BACKUP_SORT))).toEqual([
			"b",
			"c",
			"a",
		]);
	});

	test("names sort without case and with numbers in order", () => {
		expect(ids(sortBackupsBy(list, { dir: "asc", key: "name" }))).toEqual([
			"c",
			"b",
			"a",
		]);
	});

	test("equal sizes fall back to newest first in both directions", () => {
		expect(ids(sortBackupsBy(list, { dir: "desc", key: "size" }))).toEqual([
			"b",
			"c",
			"a",
		]);
		expect(ids(sortBackupsBy(list, { dir: "asc", key: "size" }))).toEqual([
			"a",
			"b",
			"c",
		]);
	});

	test("sorting does not change the list it was given", () => {
		sortBackupsBy(list, { dir: "asc", key: "name" });
		expect(ids(list)).toEqual(["a", "b", "c"]);
	});

	test("a new column starts in its natural direction, the same one flips", () => {
		expect(nextBackupSort(DEFAULT_BACKUP_SORT, "name")).toEqual({
			dir: "asc",
			key: "name",
		});
		expect(nextBackupSort(DEFAULT_BACKUP_SORT, "size")).toEqual({
			dir: "desc",
			key: "size",
		});
		expect(nextBackupSort(DEFAULT_BACKUP_SORT, "created")).toEqual({
			dir: "asc",
			key: "created",
		});
	});

	test("aria-sort names only the sorted column", () => {
		expect(ariaSort(DEFAULT_BACKUP_SORT, "created")).toBe("descending");
		expect(ariaSort({ dir: "asc", key: "name" }, "name")).toBe("ascending");
		expect(ariaSort(DEFAULT_BACKUP_SORT, "name")).toBe("none");
	});
});

describe("backups: search", () => {
	const list = [
		backup("a", {
			createdBy: { id: "u1", name: "Mira" },
			name: "before-update",
		}),
		backup("b", { location: "remote", name: "weekly", scheduleId: "s1" }),
		backup("c", {
			error: "disk full",
			location: "both",
			name: "nightly",
			status: "failed",
		}),
	];

	test("an empty search keeps everything", () => {
		expect(ids(filterBackups(list, "  "))).toEqual(["a", "b", "c"]);
	});

	test("matches the name and who made it, in any case", () => {
		expect(ids(filterBackups(list, "UPDATE"))).toEqual(["a"]);
		expect(ids(filterBackups(list, "mira"))).toEqual(["a"]);
	});

	test("matches where it is kept, its status and its error", () => {
		expect(ids(filterBackups(list, "offsite"))).toEqual(["b", "c"]);
		expect(ids(filterBackups(list, "local"))).toEqual(["a", "c"]);
		expect(ids(filterBackups(list, "failed"))).toEqual(["c"]);
		expect(ids(filterBackups(list, "disk"))).toEqual(["c"]);
		expect(ids(filterBackups(list, "scheduled"))).toEqual(["b"]);
	});

	test("every word has to match", () => {
		expect(ids(filterBackups(list, "offsite nightly"))).toEqual(["c"]);
		expect(ids(filterBackups(list, "offsite mira"))).toEqual([]);
	});
});

describe("backups: totals", () => {
	test("counts local bytes of ready archives only", () => {
		const totals = backupTotals([
			backup("a", { sizeBytes: 10 }),
			backup("b", { location: "both", sizeBytes: 20 }),
			backup("c", { location: "remote", sizeBytes: 40 }),
			backup("d", { sizeBytes: 80, status: "creating" }),
			backup("e", { sizeBytes: 0, status: "failed" }),
		]);
		expect(totals).toEqual({ count: 5, failed: 1, localBytes: 30, offsite: 2 });
	});

	test("the count says how many a search left", () => {
		expect(backupCountLabel(1, 1)).toBe("1 backup");
		expect(backupCountLabel(14, 14)).toBe("14 backups");
		expect(backupCountLabel(2, 14)).toBe("2 of 14 backups");
		expect(backupCountLabel(0, 0)).toBe("0 backups");
	});
});

describe("backups: selection and bulk delete", () => {
	const awake = { agentOnline: true };
	const asleep = { agentOnline: false };

	test("a busy backup cannot be deleted, an offsite one can while asleep", () => {
		expect(canDeleteBackup(backup("a"), awake)).toBe(true);
		expect(canDeleteBackup(backup("a", { status: "creating" }), awake)).toBe(
			false
		);
		expect(canDeleteBackup(backup("a"), asleep)).toBe(false);
		expect(canDeleteBackup(backup("a", { location: "both" }), asleep)).toBe(
			false
		);
		expect(canDeleteBackup(backup("a", { location: "remote" }), asleep)).toBe(
			true
		);
	});

	test("toggling returns a new set", () => {
		const start = new Set(["a"]);
		const added = toggleSelected(start, "b", true);
		expect([...added].sort()).toEqual(["a", "b"]);
		expect([...toggleSelected(added, "a", false)]).toEqual(["b"]);
		expect([...start]).toEqual(["a"]);
	});

	test("ids that left the list are dropped", () => {
		const kept = pruneSelection(new Set(["a", "gone"]), [
			backup("a"),
			backup("b"),
		]);
		expect([...kept]).toEqual(["a"]);
	});

	test("select all is checked, mixed or empty", () => {
		expect(selectAllState(new Set(), ["a", "b"])).toBe("none");
		expect(selectAllState(new Set(["a"]), ["a", "b"])).toBe("some");
		expect(selectAllState(new Set(["a", "b", "x"]), ["a", "b"])).toBe("all");
		expect(selectAllState(new Set(["a"]), [])).toBe("none");
	});

	test("the plan skips busy backups and adds up what is freed", () => {
		const list = [
			backup("a", { sizeBytes: 10 }),
			backup("b", { location: "both", sizeBytes: 20 }),
			backup("c", { location: "remote", sizeBytes: 40 }),
			backup("d", { status: "uploading" }),
			backup("e", { sizeBytes: 999 }),
		];
		const plan = bulkDeletePlan(list, new Set(["a", "b", "c", "d"]), awake);
		expect(ids(plan.targets)).toEqual(["a", "b", "c"]);
		expect(ids(plan.skipped)).toEqual(["d"]);
		expect(plan.localBytes).toBe(30);
		expect(plan.offsiteCopies).toBe(2);
	});

	test("while asleep only offsite-only backups are deleted", () => {
		const list = [backup("a"), backup("c", { location: "remote" })];
		const plan = bulkDeletePlan(list, new Set(["a", "c"]), asleep);
		expect(ids(plan.targets)).toEqual(["c"]);
		expect(ids(plan.skipped)).toEqual(["a"]);
		expect(plan.localBytes).toBe(0);
	});

	test("the result says what happened", () => {
		expect(bulkDeleteResultText(1, 0)).toBe("Deleted 1 backup");
		expect(bulkDeleteResultText(3, 0)).toBe("Deleted 3 backups");
		expect(bulkDeleteResultText(0, 2)).toBe("Could not delete 2 backups");
		expect(bulkDeleteResultText(2, 1)).toBe(
			"Deleted 2 backups, 1 could not be deleted"
		);
	});
});

describe("backups: restore confirmation", () => {
	const now = Date.parse("2026-11-20T13:30:00.000Z");

	test("spans read as plain words", () => {
		expect(spanInWords(-5)).toBe("less than a minute");
		expect(spanInWords(59_000)).toBe("less than a minute");
		expect(spanInWords(60_000)).toBe("1 minute");
		expect(spanInWords(59 * 60_000)).toBe("59 minutes");
		expect(spanInWords(60 * 60_000)).toBe("1 hour");
		expect(spanInWords(47 * 3_600_000)).toBe("47 hours");
		expect(spanInWords(48 * 3_600_000)).toBe("2 days");
	});

	test("says how much recent work is lost", () => {
		const target = backup("a", { createdAt: "2026-11-20T10:00:00.000Z" });
		expect(restoreImpact(target, [target], now).lostSpan).toBe("3 hours");
	});

	test("with nothing newer the current state has no backup", () => {
		const target = backup("a", { createdAt: "2026-11-20T10:00:00.000Z" });
		const older = backup("old", { createdAt: "2026-11-19T10:00:00.000Z" });
		const impact = restoreImpact(target, [older, target], now);
		expect(impact.newer).toBeNull();
		expect(impact.unprotected).toBe(true);
	});

	test("names the newest ready backup made after it", () => {
		const target = backup("a", { createdAt: "2026-11-20T10:00:00.000Z" });
		const list = [
			target,
			backup("n1", { createdAt: "2026-11-20T11:00:00.000Z", name: "eleven" }),
			backup("n2", { createdAt: "2026-11-20T13:00:00.000Z", name: "thirteen" }),
			backup("n3", {
				createdAt: "2026-11-20T13:20:00.000Z",
				name: "still creating",
				status: "creating",
			}),
		];
		const impact = restoreImpact(target, list, now);
		expect(impact.newer).toEqual({ age: "30 minutes", name: "thirteen" });
		expect(impact.unprotected).toBe(false);
	});
});

describe("page shortcut keys", () => {
	const plain = (key: string) => ({
		altKey: false,
		ctrlKey: false,
		key,
		metaKey: false,
	});

	test("a plain key comes back in lower case", () => {
		const match = createPageKeys(() => 0);
		expect(match(plain("N"), false)).toBe("n");
		expect(match(plain("Escape"), false)).toBe("escape");
	});

	test("modified, repeated and typed keys are ignored", () => {
		const match = createPageKeys(() => 0);
		expect(match({ ...plain("n"), ctrlKey: true }, false)).toBeNull();
		expect(match({ ...plain("n"), metaKey: true }, false)).toBeNull();
		expect(match({ ...plain("n"), altKey: true }, false)).toBeNull();
		expect(match({ ...plain("n"), repeat: true }, false)).toBeNull();
		expect(match(plain("n"), true)).toBeNull();
	});

	test("the key after G belongs to go-to-section", () => {
		let clock = 1000;
		const match = createPageKeys(() => clock);
		expect(match(plain("g"), false)).toBeNull();
		clock += 300;
		expect(match(plain("f"), false)).toBeNull();
		clock += 300;
		expect(match(plain("f"), false)).toBe("f");
	});

	test("G times out, and typing in a field cancels it", () => {
		let clock = 1000;
		const match = createPageKeys(() => clock);
		match(plain("g"), false);
		clock += 5000;
		expect(match(plain("f"), false)).toBe("f");
		match(plain("g"), false);
		match(plain("x"), true);
		expect(match(plain("n"), false)).toBe("n");
	});
});

describe("backup sort in the address", () => {
	test("a sort reads back from its parameter", () => {
		const sort = { dir: "asc", key: "size" } as const;
		expect(backupSortParam(sort)).toBe("size-asc");
		expect(parseBackupSort(backupSortParam(sort))).toEqual(sort);
	});

	test("a missing or unknown parameter is the default", () => {
		expect(parseBackupSort(null)).toEqual(DEFAULT_BACKUP_SORT);
		expect(parseBackupSort("size")).toEqual(DEFAULT_BACKUP_SORT);
		expect(parseBackupSort("owner-desc")).toEqual(DEFAULT_BACKUP_SORT);
		expect(parseBackupSort("name-up")).toEqual(DEFAULT_BACKUP_SORT);
	});
});
