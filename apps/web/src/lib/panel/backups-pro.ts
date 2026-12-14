import type {
	BackupRecordDto,
	BackupsResponse,
} from "@alchemy/shared/backups-offsite";

import { isBackupInFlight, LOCATION_LABELS } from "./backups";
import { GO_KEY, GO_TIMEOUT_MS } from "./sections";

/**
 * Backups tab, power-user helpers: search, sort, selection, bulk delete and
 * the wording of the restore confirmation. Pure; the tab stays thin.
 */

export type BackupSortKey = "created" | "name" | "size";

export interface BackupSort {
	dir: "asc" | "desc";
	key: BackupSortKey;
}

/** Newest first, as the list always was. */
export const DEFAULT_BACKUP_SORT: BackupSort = { dir: "desc", key: "created" };

/** The direction a column starts with: names A to Z, the rest biggest or newest first. */
const FIRST_DIRECTION: Record<BackupSortKey, BackupSort["dir"]> = {
	created: "desc",
	name: "asc",
	size: "desc",
};

/** Clicking a column: sort by it, or flip the direction when it already sorts. */
export function nextBackupSort(
	current: BackupSort,
	key: BackupSortKey
): BackupSort {
	if (current.key !== key) {
		return { dir: FIRST_DIRECTION[key], key };
	}
	return { dir: current.dir === "asc" ? "desc" : "asc", key };
}

/** The sort as it sits in the address (`?sort=name-asc`). */
export function backupSortParam(sort: BackupSort): string {
	return `${sort.key}-${sort.dir}`;
}

/** The sort from the address; anything unknown is the default, newest first. */
export function parseBackupSort(raw: string | null): BackupSort {
	const [key, dir] = (raw ?? "").split("-");
	if (
		(key === "created" || key === "name" || key === "size") &&
		(dir === "asc" || dir === "desc")
	) {
		return { dir, key };
	}
	return DEFAULT_BACKUP_SORT;
}

/** `aria-sort` of a column header. */
export function ariaSort(
	sort: BackupSort,
	key: BackupSortKey
): "ascending" | "descending" | "none" {
	if (sort.key !== key) {
		return "none";
	}
	return sort.dir === "asc" ? "ascending" : "descending";
}

function compareBackups(
	a: BackupRecordDto,
	b: BackupRecordDto,
	key: BackupSortKey
): number {
	switch (key) {
		case "name":
			return a.name.localeCompare(b.name, undefined, {
				numeric: true,
				sensitivity: "base",
			});
		case "size":
			return a.sizeBytes - b.sizeBytes;
		default:
			return a.createdAt.localeCompare(b.createdAt);
	}
}

/** A sorted copy. Ties fall back to newest first, so the order never jumps. */
export function sortBackupsBy(
	backups: readonly BackupRecordDto[],
	sort: BackupSort
): BackupRecordDto[] {
	const factor = sort.dir === "asc" ? 1 : -1;
	return backups.toSorted(
		(a, b) =>
			factor * compareBackups(a, b, sort.key) ||
			b.createdAt.localeCompare(a.createdAt) ||
			a.id.localeCompare(b.id)
	);
}

const WHITESPACE = /\s+/;

/**
 * Backups matching every word of the search. A word matches the name, who
 * made it, where it is kept ("local", "offsite"), its status or its error.
 */
export function filterBackups(
	backups: readonly BackupRecordDto[],
	query: string
): BackupRecordDto[] {
	const words = query.trim().toLowerCase().split(WHITESPACE).filter(Boolean);
	if (words.length === 0) {
		return [...backups];
	}
	return backups.filter((backup) => {
		const haystack = [
			backup.name,
			backup.createdBy?.name ?? "",
			LOCATION_LABELS[backup.location],
			backup.location === "both" ? "local offsite" : "",
			backup.status,
			backup.scheduleId ? "scheduled" : "manual",
			backup.error ?? "",
		]
			.join("\n")
			.toLowerCase();
		return words.every((word) => haystack.includes(word));
	});
}

export interface BackupTotals {
	count: number;
	failed: number;
	/** Bytes of ready archives on the server's own disk. */
	localBytes: number;
	/** Backups with an offsite copy. */
	offsite: number;
}

export function backupTotals(
	backups: readonly BackupRecordDto[]
): BackupTotals {
	const totals: BackupTotals = {
		count: backups.length,
		failed: 0,
		localBytes: 0,
		offsite: 0,
	};
	for (const backup of backups) {
		if (backup.status === "failed") {
			totals.failed += 1;
		}
		if (backup.location !== "remote" && backup.status === "ready") {
			totals.localBytes += backup.sizeBytes;
		}
		if (backup.location !== "local") {
			totals.offsite += 1;
		}
	}
	return totals;
}

/** "3 backups", or "2 of 14 backups" while a search narrows the list. */
export function backupCountLabel(shown: number, total: number): string {
	const noun = total === 1 ? "backup" : "backups";
	return shown === total ? `${total} ${noun}` : `${shown} of ${total} ${noun}`;
}

/**
 * Whether a backup can be deleted right now. Removing a local copy needs
 * the server awake; an offsite-only one does not. Nothing in flight.
 */
export function canDeleteBackup(
	backup: BackupRecordDto,
	view: Pick<BackupsResponse, "agentOnline">
): boolean {
	return (
		!isBackupInFlight(backup) &&
		(view.agentOnline || backup.location === "remote")
	);
}

/** Drop ids that left the list, e.g. deleted in another tab. */
export function pruneSelection(
	selected: ReadonlySet<string>,
	backups: readonly BackupRecordDto[]
): Set<string> {
	const present = new Set(backups.map((backup) => backup.id));
	return new Set([...selected].filter((id) => present.has(id)));
}

export function toggleSelected(
	selected: ReadonlySet<string>,
	id: string,
	on: boolean
): Set<string> {
	const next = new Set(selected);
	if (on) {
		next.add(id);
	} else {
		next.delete(id);
	}
	return next;
}

/**
 * State of the "select all" box for the rows on screen: checked when every
 * row that can be deleted is selected, mixed when only some are.
 */
export function selectAllState(
	selected: ReadonlySet<string>,
	selectableIds: readonly string[]
): "all" | "none" | "some" {
	if (selectableIds.length === 0) {
		return "none";
	}
	const picked = selectableIds.filter((id) => selected.has(id)).length;
	if (picked === 0) {
		return "none";
	}
	return picked === selectableIds.length ? "all" : "some";
}

export interface BulkDeletePlan {
	/** Bytes freed on the server's disk. */
	localBytes: number;
	/** How many of the deleted backups also lose their offsite copy. */
	offsiteCopies: number;
	/** Selected, but in flight or out of reach while the server sleeps. */
	skipped: BackupRecordDto[];
	targets: BackupRecordDto[];
}

/** What "delete selected" will do, for the confirmation. */
export function bulkDeletePlan(
	backups: readonly BackupRecordDto[],
	selected: ReadonlySet<string>,
	view: Pick<BackupsResponse, "agentOnline">
): BulkDeletePlan {
	const plan: BulkDeletePlan = {
		localBytes: 0,
		offsiteCopies: 0,
		skipped: [],
		targets: [],
	};
	for (const backup of backups) {
		if (!selected.has(backup.id)) {
			continue;
		}
		if (!canDeleteBackup(backup, view)) {
			plan.skipped.push(backup);
			continue;
		}
		plan.targets.push(backup);
		if (backup.location !== "remote") {
			plan.localBytes += backup.sizeBytes;
		}
		if (backup.location !== "local") {
			plan.offsiteCopies += 1;
		}
	}
	return plan;
}

/** Toast after a bulk delete. */
export function bulkDeleteResultText(deleted: number, failed: number): string {
	const noun = (count: number) => (count === 1 ? "backup" : "backups");
	if (failed === 0) {
		return `Deleted ${deleted} ${noun(deleted)}`;
	}
	if (deleted === 0) {
		return `Could not delete ${failed} ${noun(failed)}`;
	}
	return `Deleted ${deleted} ${noun(deleted)}, ${failed} could not be deleted`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** A time span in plain words: "less than a minute", "3 hours", "12 days". */
export function spanInWords(ms: number): string {
	const span = Math.max(0, ms);
	if (span < MINUTE) {
		return "less than a minute";
	}
	if (span < HOUR) {
		return plural(Math.floor(span / MINUTE), "minute");
	}
	if (span < 2 * DAY) {
		return plural(Math.floor(span / HOUR), "hour");
	}
	return plural(Math.floor(span / DAY), "day");
}

export interface RestoreImpact {
	/** How much recent work the restore throws away, e.g. "3 hours". */
	lostSpan: string;
	/**
	 * The newest ready backup made after the one being restored, if any: the
	 * way back should the restore turn out to be a mistake.
	 */
	newer: { age: string; name: string } | null;
	/** True when nothing newer exists: the current state has no backup. */
	unprotected: boolean;
}

/** Facts for the restore confirmation: what is lost and whether a way back exists. */
export function restoreImpact(
	backup: BackupRecordDto,
	backups: readonly BackupRecordDto[],
	now: number = Date.now()
): RestoreImpact {
	const created = Date.parse(backup.createdAt);
	let newest: BackupRecordDto | null = null;
	for (const other of backups) {
		if (
			other.id !== backup.id &&
			other.status === "ready" &&
			other.createdAt > backup.createdAt &&
			(!newest || other.createdAt > newest.createdAt)
		) {
			newest = other;
		}
	}
	return {
		lostSpan: spanInWords(now - created),
		newer: newest
			? {
					age: spanInWords(now - Date.parse(newest.createdAt)),
					name: newest.name,
				}
			: null,
		unprotected: newest === null,
	};
}

/** A key press as the page shortcut handler sees it. */
export interface PageKeyEvent {
	altKey: boolean;
	ctrlKey: boolean;
	key: string;
	metaKey: boolean;
	repeat?: boolean;
}

/**
 * Tracks single-key page shortcuts next to the panel's "G then a letter"
 * navigation: returns the lower-case key to act on, or null when the press
 * is a modified key, a repeat, typed into a field, or part of a "G" sequence.
 */
export function createPageKeys(
	now: () => number = Date.now
): (event: PageKeyEvent, typing: boolean) => string | null {
	let armedAt = 0;
	return (event, typing) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
			return null;
		}
		if (typing) {
			armedAt = 0;
			return null;
		}
		const key = event.key.toLowerCase();
		if (armedAt && now() - armedAt < GO_TIMEOUT_MS) {
			// Second key of "G then a letter": the panel handles it.
			armedAt = 0;
			return null;
		}
		if (key === GO_KEY) {
			armedAt = now();
			return null;
		}
		return key;
	};
}
