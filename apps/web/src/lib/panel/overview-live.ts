import { stripAnsi } from "./ansi";

/**
 * Helpers for the "right now" row of the Overview: the last console lines
 * and the at-a-glance facts (players, last backup, next scheduled task).
 */

export type LineLevel = "error" | "warn" | null;

const ERROR_PATTERN = /\b(?:ERROR|SEVERE|FATAL)\b|Exception\b/;
const WARN_PATTERN = /\bWARN(?:ING)?\b/;

/** How serious a console line is, for a quiet tint. */
export function lineLevel(line: string): LineLevel {
	if (ERROR_PATTERN.test(line)) {
		return "error";
	}
	if (WARN_PATTERN.test(line)) {
		return "warn";
	}
	return null;
}

export interface TailLine {
	id: number;
	level: LineLevel;
	text: string;
}

export interface TailState {
	lines: TailLine[];
	nextId: number;
}

export const EMPTY_TAIL: TailState = { lines: [], nextId: 0 };

/**
 * Add console lines to the tail and keep only the newest `max`. Colour
 * codes are removed and blank lines dropped, so the few visible rows all
 * carry something.
 */
export function appendTail(
	state: TailState,
	incoming: readonly string[],
	max: number
): TailState {
	let { nextId } = state;
	const added: TailLine[] = [];
	for (const raw of incoming) {
		const text = stripAnsi(raw).trimEnd();
		if (text.trim() === "") {
			continue;
		}
		added.push({ id: nextId, level: lineLevel(text), text });
		nextId += 1;
	}
	if (added.length === 0) {
		return state;
	}
	return { lines: [...state.lines, ...added].slice(-max), nextId };
}

/** "Steve", "Steve and Alex", "Steve, Alex and 3 more". */
export function summarizeNames(names: readonly string[], show = 2): string {
	const shown = names.slice(0, show);
	const rest = names.length - shown.length;
	if (shown.length === 0) {
		return "";
	}
	if (rest > 0) {
		return `${shown.join(", ")} and ${rest} more`;
	}
	if (shown.length === 1) {
		return shown[0] ?? "";
	}
	return `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

export interface GlanceBackup {
	createdAt: string;
	name: string;
	sizeBytes: number;
	status: string;
}

/** The newest backup that finished, or null. */
export function latestBackup<T extends GlanceBackup>(
	backups: readonly T[]
): T | null {
	let newest: T | null = null;
	for (const backup of backups) {
		if (backup.status !== "ready") {
			continue;
		}
		if (
			!newest ||
			new Date(backup.createdAt).getTime() >
				new Date(newest.createdAt).getTime()
		) {
			newest = backup;
		}
	}
	return newest;
}

export interface GlanceSchedule {
	enabled: boolean;
	name: string;
	nextRunAt: string | null;
}

/** The enabled schedule that runs next, or null. */
export function nextSchedule<T extends GlanceSchedule>(
	schedules: readonly T[],
	now = Date.now()
): T | null {
	let next: T | null = null;
	let nextTime = Number.POSITIVE_INFINITY;
	for (const schedule of schedules) {
		if (!(schedule.enabled && schedule.nextRunAt)) {
			continue;
		}
		const time = new Date(schedule.nextRunAt).getTime();
		if (Number.isNaN(time) || time < now - 60_000) {
			continue;
		}
		if (time < nextTime) {
			next = schedule;
			nextTime = time;
		}
	}
	return next;
}

const DAY_MS = 86_400_000;

/** A backup older than a week on a server that runs is worth a nudge. */
export function backupIsStale(createdAt: string, now = Date.now()): boolean {
	const time = new Date(createdAt).getTime();
	return !Number.isNaN(time) && now - time > 7 * DAY_MS;
}
