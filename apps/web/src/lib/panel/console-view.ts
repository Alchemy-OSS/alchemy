import type { GameId } from "@alchemy/shared/games";
import type { PowerState } from "@alchemy/shared/protocol";

import { stripAnsi } from "./ansi";
import { consoleFilters, consoleLineMatches } from "./game-helpers";

/**
 * How the console shows its log: line levels and their tint, hidden
 * timestamps, text size, pausing, pasted commands and the connection label.
 */

const ESC = String.fromCharCode(27);
const RESET = `${ESC}[0m`;

// ---------------------------------------------------------------------------
// Levels
// ---------------------------------------------------------------------------

export type ConsoleLevel = "error" | "info" | "warn";

/** `> cmd`: this browser's echo of a sent command. */
const LOCAL_ECHO_LINE = /^> \S/;

const JAVA_ERROR_TAG = /\[[^\]]*[/ ](?:ERROR|FATAL)\]/;
const JAVA_WARN_TAG = /\[[^\]]*[/ ]WARN\]/;
const JAVA_INFO_TAG = /\[[^\]]*[/ ](?:INFO|DEBUG|TRACE)\]/;
/** Stack traces carry no level of their own. */
const JAVA_TRACE =
	/Exception\b|^\s*at [\w$.]+\(|^Caused by: |^\s*\.\.\. \d+ more/;

const BEDROCK_ERROR = /\bERROR\b/;
const BEDROCK_WARN = /\bWARN\]/;

const SOURCE_ERROR = /\b(?:error|failed|fatal)\b/i;
const SOURCE_WARN = /\bwarning\b/i;

function javaLevel(line: string): ConsoleLevel {
	if (JAVA_ERROR_TAG.test(line)) {
		return "error";
	}
	if (JAVA_WARN_TAG.test(line)) {
		return "warn";
	}
	if (JAVA_INFO_TAG.test(line)) {
		return "info";
	}
	return JAVA_TRACE.test(line) ? "error" : "info";
}

/** The level of a console line with its colour codes already removed. */
export function consoleLineLevel(gameId: GameId, line: string): ConsoleLevel {
	if (LOCAL_ECHO_LINE.test(line)) {
		return "info";
	}
	switch (gameId) {
		case "minecraft-java":
			return javaLevel(line);
		case "minecraft-bedrock":
			if (BEDROCK_ERROR.test(line)) {
				return "error";
			}
			return BEDROCK_WARN.test(line) ? "warn" : "info";
		default:
			if (SOURCE_ERROR.test(line)) {
				return "error";
			}
			return SOURCE_WARN.test(line) ? "warn" : "info";
	}
}

/** What the filter of the console toolbar offers, in menu order. */
export const CONSOLE_VIEW_FILTERS = [
	"all",
	"problems",
	"errors",
	"chat",
	"commands",
] as const;
export type ConsoleViewFilter = (typeof CONSOLE_VIEW_FILTERS)[number];

/** Filters a game offers: no Chat or Commands where the game has none (more games). */
export function consoleViewFilters(gameId: GameId): ConsoleViewFilter[] {
	const offered: readonly string[] = consoleFilters(gameId);
	return CONSOLE_VIEW_FILTERS.filter(
		(filter) =>
			(filter !== "chat" && filter !== "commands") || offered.includes(filter)
	);
}

export const CONSOLE_VIEW_FILTER_LABELS: Record<ConsoleViewFilter, string> = {
	all: "All lines",
	chat: "Chat",
	commands: "Commands",
	errors: "Errors",
	problems: "Warnings and errors",
};

export function isConsoleViewFilter(
	value: unknown
): value is ConsoleViewFilter {
	return (
		typeof value === "string" &&
		(CONSOLE_VIEW_FILTERS as readonly string[]).includes(value)
	);
}

function matchesViewFilter(
	gameId: GameId,
	filter: ConsoleViewFilter,
	line: string,
	level: ConsoleLevel
): boolean {
	switch (filter) {
		case "all":
			return true;
		case "problems":
			return level !== "info";
		case "errors":
			return level === "error";
		default:
			return consoleLineMatches(gameId, filter, line);
	}
}

// ---------------------------------------------------------------------------
// Timestamps
// ---------------------------------------------------------------------------

const SGR = `(?:${ESC}\\[[0-9;]*m)*`;
/** `[12:00:00] [Server thread/INFO]: …` (vanilla, Forge, Fabric). */
const BRACKET_TIME = new RegExp(`^(${SGR})\\[\\d{2}:\\d{2}:\\d{2}\\] `);
/** `[12:00:00 INFO]: …` (Paper) and `[2026-01-01 12:00:00:000 INFO] …` (Bedrock). */
const BRACKET_TIME_LEVEL = new RegExp(
	`^(${SGR})\\[(?:\\d{4}-\\d{2}-\\d{2} )?\\d{2}:\\d{2}:\\d{2}(?::\\d{3})? (?=[A-Z]+\\])`
);
/** `L 01/31/2026 - 12:00:00: …` (Source). */
const SOURCE_TIME = new RegExp(
	`^(${SGR})L \\d{2}/\\d{2}/\\d{4} - \\d{2}:\\d{2}:\\d{2}: `
);

/** A console line without the time the game put in front of it. */
export function hideConsoleTimestamp(line: string): string {
	if (BRACKET_TIME.test(line)) {
		return line.replace(BRACKET_TIME, "$1");
	}
	if (BRACKET_TIME_LEVEL.test(line)) {
		return line.replace(BRACKET_TIME_LEVEL, "$1[");
	}
	return line.replace(SOURCE_TIME, "$1");
}

// ---------------------------------------------------------------------------
// What the two views show
// ---------------------------------------------------------------------------

const LEVEL_COLOR: Record<ConsoleLevel, string | null> = {
	error: `${ESC}[31m`,
	info: null,
	warn: `${ESC}[33m`,
};

export interface ConsoleLineOptions {
	/** False hides the time at the start of each line. */
	timestamps: boolean;
}

/**
 * A raw console line as the terminal shows it: warnings in yellow and
 * errors in red, unless the game coloured the line itself.
 */
export function terminalConsoleLine(
	gameId: GameId,
	raw: string,
	options: ConsoleLineOptions
): string {
	const line = options.timestamps ? raw : hideConsoleTimestamp(raw);
	if (line.includes(ESC)) {
		return line;
	}
	const color = LEVEL_COLOR[consoleLineLevel(gameId, line)];
	return color ? `${color}${line}${RESET}` : line;
}

/** A line of the plain-text view. */
export interface ConsoleViewEntry {
	/** Absolute position in the stream; stable while old lines scroll away. */
	id: number;
	level: ConsoleLevel;
	text: string;
}

/**
 * Lines of the plain-text view: colour codes removed, blank lines dropped,
 * kept when they pass the `filter` (and the search `matcher`). `base` is the
 * stream position of `lines[0]`.
 */
export function consoleViewEntries(
	lines: readonly string[],
	gameId: GameId,
	filter: ConsoleViewFilter,
	options: ConsoleLineOptions & {
		base?: number;
		matcher?: ((line: string) => boolean) | null;
	}
): ConsoleViewEntry[] {
	const base = options.base ?? 0;
	const matcher = options.matcher ?? null;
	const result: ConsoleViewEntry[] = [];
	for (const [index, raw] of lines.entries()) {
		const line = stripAnsi(raw).trimEnd();
		if (!line) {
			continue;
		}
		const level = consoleLineLevel(gameId, line);
		if (
			matchesViewFilter(gameId, filter, line, level) &&
			(matcher === null || matcher(line))
		) {
			result.push({
				id: base + index,
				level,
				text: options.timestamps ? line : hideConsoleTimestamp(line),
			});
		}
	}
	return result;
}

// ---------------------------------------------------------------------------
// View preferences (text size, timestamps, wrap), shared by all servers
// ---------------------------------------------------------------------------

export const CONSOLE_VIEW_KEY = "alchemy:console-view";
export const CONSOLE_FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20] as const;
export const CONSOLE_FONT_DEFAULT = 13;

export interface ConsoleViewPrefs {
	fontSize: number;
	timestamps: boolean;
	wrap: boolean;
}

export const DEFAULT_CONSOLE_VIEW: ConsoleViewPrefs = {
	fontSize: CONSOLE_FONT_DEFAULT,
	timestamps: true,
	wrap: true,
};

function nearestFontSize(size: number): number {
	let best: number = CONSOLE_FONT_DEFAULT;
	for (const candidate of CONSOLE_FONT_SIZES) {
		if (Math.abs(candidate - size) < Math.abs(best - size)) {
			best = candidate;
		}
	}
	return best;
}

export function parseConsoleViewPrefs(raw: string | null): ConsoleViewPrefs {
	if (!raw) {
		return DEFAULT_CONSOLE_VIEW;
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) {
			return DEFAULT_CONSOLE_VIEW;
		}
		const value = parsed as Record<string, unknown>;
		return {
			fontSize:
				typeof value.fontSize === "number" && Number.isFinite(value.fontSize)
					? nearestFontSize(value.fontSize)
					: DEFAULT_CONSOLE_VIEW.fontSize,
			timestamps:
				typeof value.timestamps === "boolean"
					? value.timestamps
					: DEFAULT_CONSOLE_VIEW.timestamps,
			wrap:
				typeof value.wrap === "boolean"
					? value.wrap
					: DEFAULT_CONSOLE_VIEW.wrap,
		};
	} catch {
		return DEFAULT_CONSOLE_VIEW;
	}
}

/** The next text size up (1) or down (-1); stays put at either end. */
export function stepConsoleFontSize(size: number, delta: -1 | 1): number {
	const index = CONSOLE_FONT_SIZES.indexOf(
		nearestFontSize(size) as (typeof CONSOLE_FONT_SIZES)[number]
	);
	const next = Math.min(
		CONSOLE_FONT_SIZES.length - 1,
		Math.max(0, index + delta)
	);
	return CONSOLE_FONT_SIZES[next] ?? CONSOLE_FONT_DEFAULT;
}

// ---------------------------------------------------------------------------
// Pause
// ---------------------------------------------------------------------------

export interface ConsoleStreamEvent {
	lines: string[];
	type: "append" | "reset";
}
type StreamListener = (event: ConsoleStreamEvent) => void;
type StreamSubscribe = (listener: StreamListener) => () => void;

interface GateEntry {
	held: number;
	pending: ConsoleStreamEvent | null;
	/** The source hands over the current buffer first; that always passes. */
	primed: boolean;
}

function mergePending(
	pending: ConsoleStreamEvent | null,
	event: ConsoleStreamEvent
): ConsoleStreamEvent {
	if (event.type === "reset" || pending === null) {
		return { lines: [...event.lines], type: event.type };
	}
	return { lines: [...pending.lines, ...event.lines], type: pending.type };
}

/**
 * Sits between the console stream and the views. While paused it holds new
 * lines back, so the log stands still to be read; resuming delivers them in
 * order. Nothing is lost: the socket's own buffer keeps filling meanwhile.
 */
export class ConsoleGate {
	#paused = false;
	readonly #source: StreamSubscribe;
	readonly #entries = new Map<StreamListener, GateEntry>();
	readonly #heldListeners = new Set<(held: number) => void>();

	constructor(source: StreamSubscribe) {
		this.#source = source;
	}

	get paused(): boolean {
		return this.#paused;
	}

	/** Lines held back since the pause (the most any view is waiting for). */
	get held(): number {
		let held = 0;
		for (const entry of this.#entries.values()) {
			held = Math.max(held, entry.held);
		}
		return held;
	}

	readonly subscribe = (listener: StreamListener): (() => void) => {
		const entry: GateEntry = { held: 0, pending: null, primed: false };
		this.#entries.set(listener, entry);
		const unsubscribe = this.#source((event) =>
			this.#deliver(listener, entry, event)
		);
		entry.primed = true;
		return () => {
			unsubscribe();
			this.#entries.delete(listener);
			this.#emitHeld();
		};
	};

	/** Hear how many lines are held back. Returns the function that stops it. */
	readonly onHeld = (listener: (held: number) => void): (() => void) => {
		this.#heldListeners.add(listener);
		return () => {
			this.#heldListeners.delete(listener);
		};
	};

	setPaused(paused: boolean): void {
		if (paused === this.#paused) {
			return;
		}
		this.#paused = paused;
		if (paused) {
			return;
		}
		for (const [listener, entry] of this.#entries) {
			const { pending } = entry;
			entry.pending = null;
			entry.held = 0;
			if (pending) {
				listener(pending);
			}
		}
		this.#emitHeld();
	}

	#deliver(
		listener: StreamListener,
		entry: GateEntry,
		event: ConsoleStreamEvent
	) {
		// biome-ignore lint/suspicious/noUnnecessaryConditions: #paused changes through setPaused; the checker reads only its first value
		if (!(this.#paused && entry.primed)) {
			entry.primed = true;
			listener(event);
			return;
		}
		entry.pending = mergePending(entry.pending, event);
		entry.held = event.type === "reset" ? 0 : entry.held + event.lines.length;
		this.#emitHeld();
	}

	#emitHeld() {
		const { held } = this;
		for (const listener of this.#heldListeners) {
			listener(held);
		}
	}
}

/** "Paused", "Paused, 12 new lines", "12 new lines" or "Latest". */
export function newLinesLabel(paused: boolean, count: number): string {
	const lines = count === 1 ? "1 new line" : `${count} new lines`;
	if (paused) {
		return count > 0 ? `Paused, ${lines}` : "Paused";
	}
	return count > 0 ? lines : "Jump to latest";
}

// ---------------------------------------------------------------------------
// Pasting several lines
// ---------------------------------------------------------------------------

const LINE_BREAK = /\r\n|\r|\n/;
/** The most commands one paste may send. */
export const PASTE_COMMAND_LIMIT = 100;

/** The commands in a pasted text: one per line, blank lines skipped. */
export function splitPastedCommands(text: string): string[] {
	return text
		.split(LINE_BREAK)
		.map((line) => line.trim())
		.filter((line) => line !== "");
}

/** What a paste of several lines becomes when the user wants one command. */
export function joinPastedCommands(commands: readonly string[]): string {
	return commands.join(" ");
}

// ---------------------------------------------------------------------------
// Connection
// ---------------------------------------------------------------------------

export type ConsoleConnectionTone = "busy" | "live" | "off";

export interface ConsoleConnection {
	/** For screen readers, said when it changes. */
	announcement: string;
	/** The panel lost its live connection and a retry makes sense. */
	canRetry: boolean;
	/** The server is stopped or crashed and can be started from here. */
	canStart: boolean;
	label: string;
	tone: ConsoleConnectionTone;
}

/**
 * One label for the state of the console: first whether the panel is
 * connected at all, then what the game is doing.
 */
export function consoleConnection(input: {
	powerState: PowerState | null;
	reconnectAttempt: number;
	status: "closed" | "connecting" | "open";
}): ConsoleConnection {
	const { powerState, reconnectAttempt, status } = input;
	if (status !== "open") {
		if (reconnectAttempt === 0 && status === "connecting") {
			return {
				announcement: "Connecting to the console",
				canRetry: false,
				canStart: false,
				label: "Connecting",
				tone: "busy",
			};
		}
		return {
			announcement: "Connection lost. Reconnecting.",
			canRetry: true,
			canStart: false,
			label:
				reconnectAttempt > 1
					? `Reconnecting, attempt ${reconnectAttempt}`
					: "Reconnecting",
			tone: "busy",
		};
	}
	switch (powerState) {
		case "running":
			return {
				announcement: "Console connected, streaming live",
				canRetry: false,
				canStart: false,
				label: "Live",
				tone: "live",
			};
		case "starting":
			return {
				announcement: "The server is starting",
				canRetry: false,
				canStart: false,
				label: "Starting",
				tone: "busy",
			};
		case "stopping":
			return {
				announcement: "The server is stopping",
				canRetry: false,
				canStart: false,
				label: "Stopping",
				tone: "busy",
			};
		case "installing":
			return {
				announcement: "The server is installing",
				canRetry: false,
				canStart: false,
				label: "Installing",
				tone: "busy",
			};
		case "crashed":
			return {
				announcement: "The server crashed",
				canRetry: false,
				canStart: true,
				label: "Crashed",
				tone: "off",
			};
		default:
			return {
				announcement: "The server is stopped",
				canRetry: false,
				canStart: true,
				label: "Stopped",
				tone: "off",
			};
	}
}
