/**
 * Activity tab, power-user helpers: sorting entries into a few plain
 * categories, who did it, filters, day groups, the section an entry leads
 * to and the text behind "copy details". Pure.
 */

import { dayNumber, zonedDate } from "@/lib/time-zone";

/** The fields of an activity entry these helpers read (see `ActivityEntry`). */
export interface ActivityLike {
	actor?: { email: string | null; id: string; name: string } | null;
	actorType?: string;
	createdAt: string;
	id: string;
	ip?: string | null;
	message: string;
	metadata?: Record<string, unknown>;
	type: string;
	userAgent?: string | null;
}

export type ActivityCategoryId =
	| "access"
	| "backups"
	| "billing"
	| "console"
	| "files"
	| "mods"
	| "other"
	| "players"
	| "power"
	| "schedules"
	| "server"
	| "settings";

export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategoryId, string> = {
	access: "Members and access",
	backups: "Backups",
	billing: "Billing",
	console: "Console",
	files: "Files",
	mods: "Mods",
	other: "Other",
	players: "Players",
	power: "Power and sleep",
	schedules: "Schedules",
	server: "Server",
	settings: "Settings",
};

/** First match wins, so the longer prefixes come before the shorter ones. */
const CATEGORY_PREFIXES: readonly [string, ActivityCategoryId][] = [
	["server.hibernate", "power"],
	["server.auto_hibernate", "power"],
	["server.autowake", "power"],
	["server.public_wake", "power"],
	["server.wake", "power"],
	["server.updated", "settings"],
	["server.version_changed", "settings"],
	["server.plan", "billing"],
	["server.static_ip", "billing"],
	["power", "power"],
	["hibernat", "power"],
	["wake", "power"],
	["backup", "backups"],
	["schedule", "schedules"],
	["files", "files"],
	["sftp", "files"],
	["console", "console"],
	["command", "console"],
	["players", "players"],
	["mods", "mods"],
	["members", "access"],
	["security", "access"],
	["billing", "billing"],
	["trial", "billing"],
	["notifications", "settings"],
	["domains", "settings"],
	["server", "server"],
	["provision", "server"],
	["metrics", "server"],
];

export function activityCategory(type: string): ActivityCategoryId {
	const lower = type.toLowerCase();
	return (
		CATEGORY_PREFIXES.find(([prefix]) => lower.startsWith(prefix))?.[1] ??
		"other"
	);
}

/** Section of the panel an entry is about; "" is the overview. */
const CATEGORY_SEGMENT: Partial<Record<ActivityCategoryId, string>> = {
	access: "settings",
	backups: "backups",
	billing: "settings",
	console: "console",
	files: "files",
	mods: "mods",
	players: "players",
	power: "console",
	schedules: "schedules",
	settings: "settings",
};

const SEGMENT_LABELS: Record<string, string> = {
	backups: "Backups",
	console: "Console",
	files: "Files",
	mods: "Mods",
	players: "Players",
	schedules: "Schedules",
	settings: "Settings",
};

export interface ActivityTarget {
	/** "Open backups" */
	label: string;
	/** Panel section segment, e.g. "backups". */
	segment: string;
}

/** Where an entry leads: the section holding the thing it is about, if any. */
export function activityTarget(type: string): ActivityTarget | null {
	const lower = type.toLowerCase();
	// A full disk is fixed in the file manager, not on the overview.
	const segment = lower.startsWith("server.disk")
		? "files"
		: CATEGORY_SEGMENT[activityCategory(type)];
	if (!segment) {
		return null;
	}
	return {
		label: `Open ${(SEGMENT_LABELS[segment] ?? segment).toLowerCase()}`,
		segment,
	};
}

const AUTOMATED_LABELS: Record<string, string> = {
	api_key: "API key",
	schedule: "Schedules",
	sftp: "SFTP",
	system: "System",
	waker: "Player joining",
};

export interface ActivityPerson {
	/** Stable key for the filter: a user id, or "auto:<kind>" for automation. */
	id: string;
	label: string;
}

/** Who did it: the person when known, else the kind of automation. */
export function activityPerson(entry: ActivityLike): ActivityPerson {
	if (entry.actor) {
		return { id: entry.actor.id, label: entry.actor.name };
	}
	const kind =
		entry.actorType && entry.actorType !== "user" ? entry.actorType : "system";
	return {
		id: `auto:${kind}`,
		label: AUTOMATED_LABELS[kind] ?? "System",
	};
}

export interface Facet<T extends string = string> {
	count: number;
	id: T;
	label: string;
}

export interface ActivityFacets {
	categories: Facet<ActivityCategoryId>[];
	people: Facet[];
}

/** The categories and people that occur, most frequent first. */
export function activityFacets(
	entries: readonly ActivityLike[]
): ActivityFacets {
	const categories = new Map<ActivityCategoryId, number>();
	const people = new Map<string, Facet>();
	for (const entry of entries) {
		const category = activityCategory(entry.type);
		categories.set(category, (categories.get(category) ?? 0) + 1);
		const person = activityPerson(entry);
		const seen = people.get(person.id);
		if (seen) {
			seen.count += 1;
		} else {
			people.set(person.id, { ...person, count: 1 });
		}
	}
	const byCount = (a: Facet, b: Facet) =>
		b.count - a.count || a.label.localeCompare(b.label);
	return {
		categories: [...categories.entries()]
			.map(([id, count]) => ({
				count,
				id,
				label: ACTIVITY_CATEGORY_LABELS[id],
			}))
			.sort(byCount),
		people: [...people.values()].sort(byCount),
	};
}

export interface ActivityFilter {
	/** A category id, or null for all. */
	category: ActivityCategoryId | null;
	/** A person id from {@link activityPerson}, or null for everyone. */
	person: string | null;
	query: string;
}

export const NO_ACTIVITY_FILTER: ActivityFilter = {
	category: null,
	person: null,
	query: "",
};

export function isFiltering(filter: ActivityFilter): boolean {
	return (
		filter.category !== null ||
		filter.person !== null ||
		filter.query.trim().length > 0
	);
}

const WHITESPACE = /\s+/;

function metadataText(metadata: Record<string, unknown> | undefined): string {
	if (!metadata) {
		return "";
	}
	try {
		return JSON.stringify(metadata);
	} catch {
		return "";
	}
}

/**
 * Entries of a category and a person that match every word of the search.
 * A word matches the message, the type, who did it, the IP or the details.
 */
export function filterActivity<T extends ActivityLike>(
	entries: readonly T[],
	filter: ActivityFilter
): T[] {
	const words = filter.query
		.trim()
		.toLowerCase()
		.split(WHITESPACE)
		.filter(Boolean);
	return entries.filter((entry) => {
		if (filter.category && activityCategory(entry.type) !== filter.category) {
			return false;
		}
		const person = activityPerson(entry);
		if (filter.person && person.id !== filter.person) {
			return false;
		}
		if (words.length === 0) {
			return true;
		}
		const haystack = [
			entry.message,
			entry.type,
			ACTIVITY_CATEGORY_LABELS[activityCategory(entry.type)],
			person.label,
			entry.actor?.email ?? "",
			entry.ip ?? "",
			metadataText(entry.metadata),
		]
			.join("\n")
			.toLowerCase();
		return words.every((word) => haystack.includes(word));
	});
}

/** "Today", "Yesterday", then the full date, on the reader's calendar. */
export function dayLabel(
	iso: string,
	timeZone: string,
	now: number = Date.now()
): string {
	const date = new Date(iso);
	const today = new Date(now);
	const days = dayNumber(today, timeZone) - dayNumber(date, timeZone);
	if (days === 0) {
		return "Today";
	}
	if (days === 1) {
		return "Yesterday";
	}
	return date.toLocaleDateString("en", {
		day: "numeric",
		month: "long",
		timeZone,
		weekday: "long",
		year:
			zonedDate(date, timeZone).year === zonedDate(today, timeZone).year
				? undefined
				: "numeric",
	});
}

export interface DayGroup<T> {
	entries: T[];
	label: string;
}

/** Entries under day headings, in the order given (the API sends newest first). */
export function groupByDay<T extends ActivityLike>(
	entries: readonly T[],
	timeZone: string,
	now: number = Date.now()
): DayGroup<T>[] {
	const groups: DayGroup<T>[] = [];
	const byLabel = new Map<string, DayGroup<T>>();
	for (const entry of entries) {
		const label = dayLabel(entry.createdAt, timeZone, now);
		let group = byLabel.get(label);
		if (!group) {
			group = { entries: [], label };
			byLabel.set(label, group);
			groups.push(group);
		}
		group.entries.push(entry);
	}
	return groups;
}

/**
 * Everything known about an entry as plain text, for pasting into a
 * support request or a chat. Empty fields are left out.
 */
export function activityDetails(entry: ActivityLike): string {
	const person = activityPerson(entry);
	const who = entry.actor?.email
		? `${person.label} (${entry.actor.email})`
		: person.label;
	const details = metadataText(entry.metadata);
	const lines: [string, string | null | undefined][] = [
		["What", entry.message],
		["When", entry.createdAt],
		["Type", entry.type],
		["By", who],
		["IP", entry.ip],
		["Browser", entry.userAgent],
		["Details", details && details !== "{}" ? details : null],
		["Entry", entry.id],
	];
	return lines
		.filter(([, value]) => value)
		.map(([label, value]) => `${label}: ${value}`)
		.join("\n");
}

const FORMULA_START = /^[=+\-@]/;
const NEEDS_QUOTES = /[",\n\r]/;

function csvCell(value: string): string {
	// A leading =, +, - or @ would run as a formula in a spreadsheet.
	const safe = FORMULA_START.test(value) ? `'${value}` : value;
	return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The entries as CSV (time, type, who, message, IP, details), newest first as given. */
export function activityCsv(entries: readonly ActivityLike[]): string {
	const rows = [["time", "type", "by", "message", "ip", "details"]];
	for (const entry of entries) {
		const details = metadataText(entry.metadata);
		rows.push([
			entry.createdAt,
			entry.type,
			activityPerson(entry).label,
			entry.message,
			entry.ip ?? "",
			details === "{}" ? "" : details,
		]);
	}
	return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
