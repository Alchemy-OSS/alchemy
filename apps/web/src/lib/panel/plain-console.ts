import type { GameId } from "@alchemy/shared/games";

import { stripAnsi } from "./ansi";
import { advanceConsoleTotal, type ConsoleEntry } from "./console";
import { type ConsoleFilter, consoleLineMatches } from "./game-helpers";

type LineMatcher = (line: string) => boolean;

interface Criteria {
	filter: ConsoleFilter;
	gameId: GameId;
	matcher: LineMatcher | null;
}

/** Stripped, non-empty `lines` keyed by absolute position (`base` + index). */
function stripEntries(lines: readonly string[], base: number): ConsoleEntry[] {
	const entries: ConsoleEntry[] = [];
	for (const [index, raw] of lines.entries()) {
		const text = stripAnsi(raw).trimEnd();
		if (text) {
			entries.push({ id: base + index, text });
		}
	}
	return entries;
}

/** `entries` (ascending ids) from the first one at or after `firstId`. */
function dropBefore(entries: ConsoleEntry[], firstId: number): ConsoleEntry[] {
	const start = entries.findIndex((entry) => entry.id >= firstId);
	if (start === 0 || entries.length === 0) {
		return entries;
	}
	return start === -1 ? [] : entries.slice(start);
}

function matches(criteria: Criteria, entry: ConsoleEntry): boolean {
	return (
		consoleLineMatches(criteria.gameId, criteria.filter, entry.text) &&
		(criteria.matcher === null || criteria.matcher(entry.text))
	);
}

/**
 * Lines of the plain console view (level filters, search in screen-reader
 * mode, and every phone), kept up to date one console event at a time:
 * each line is stripped of ANSI once when it arrives, and an append runs
 * the filter and the search on the new lines only. Lines leave with the
 * socket buffer (`limit`, by absolute position), so the view never holds
 * more than the terminal would. `view` returns the same array while
 * nothing visible changed, so React skips the render.
 */
export class PlainConsoleLines {
	private readonly limit: number;
	private entries: ConsoleEntry[] = [];
	private total = 0;
	private criteria: Criteria | null = null;
	private visible: ConsoleEntry[] = [];

	constructor(limit: number) {
		this.limit = limit;
	}

	/** Apply a console event of the panel socket. */
	apply(event: { type: "reset" | "append"; lines: readonly string[] }): void {
		const base = event.type === "reset" ? 0 : this.total;
		this.total = advanceConsoleTotal(this.total, event);
		const firstKept = this.total - this.limit;
		// An event longer than `limit` already lost its own oldest lines.
		const added = dropBefore(stripEntries(event.lines, base), firstKept);
		if (event.type === "reset") {
			this.entries = added;
			this.criteria = null;
			return;
		}
		this.entries = dropBefore(this.entries, firstKept).concat(added);
		const { criteria } = this;
		if (!criteria) {
			return;
		}
		const shown = added.filter((entry) => matches(criteria, entry));
		const next = dropBefore(this.visible, firstKept);
		this.visible = shown.length > 0 ? next.concat(shown) : next;
	}

	/** Matching lines, oldest first. */
	view(
		gameId: GameId,
		filter: ConsoleFilter,
		matcher: LineMatcher | null
	): ConsoleEntry[] {
		const current = this.criteria;
		const unchanged =
			current !== null &&
			current.gameId === gameId &&
			current.filter === filter &&
			current.matcher === matcher;
		if (!unchanged) {
			const criteria: Criteria = { filter, gameId, matcher };
			this.criteria = criteria;
			this.visible = this.entries.filter((entry) => matches(criteria, entry));
		}
		return this.visible;
	}
}
