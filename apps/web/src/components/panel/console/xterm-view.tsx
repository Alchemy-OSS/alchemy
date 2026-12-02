"use client";

import "@xterm/xterm/css/xterm.css";

import { FitAddon } from "@xterm/addon-fit";
import { type ISearchOptions, SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef } from "react";

import {
	CONSOLE_BUFFER_LINES,
	type ConsoleListener,
} from "@/lib/panel/use-console-buffer";

const NEWLINES = /\r?\n/g;
/** ESC c — full terminal reset (clears screen and scrollback). */
const FULL_RESET = "\u001bc";

const THEME = {
	background: "#000000",
	black: "#171717",
	blue: "#60a5fa",
	brightBlack: "#525252",
	brightBlue: "#93c5fd",
	brightCyan: "#67e8f9",
	brightGreen: "#86efac",
	brightMagenta: "#f0abfc",
	brightRed: "#fca5a5",
	brightWhite: "#fafafa",
	brightYellow: "#fde68a",
	cursor: "#ffffff",
	cursorAccent: "#000000",
	cyan: "#22d3ee",
	foreground: "#e5e5e5",
	green: "#4ade80",
	magenta: "#e879f9",
	red: "#f87171",
	selectionBackground: "rgba(255, 255, 255, 0.2)",
	white: "#e5e5e5",
	yellow: "#facc15",
};

/**
 * Search highlights (v7 P5), from the same palette as THEME. xterm needs
 * `#RRGGBB` colors here (no alpha).
 */
const SEARCH_DECORATIONS: NonNullable<ISearchOptions["decorations"]> = {
	activeMatchBackground: "#854d0e",
	activeMatchBorder: THEME.yellow,
	activeMatchColorOverviewRuler: THEME.yellow,
	matchBackground: "#404040",
	matchBorder: THEME.brightBlack,
	matchOverviewRuler: THEME.brightBlack,
};

/** Search options of the console search bar. */
export interface ConsoleSearchQuery {
	caseSensitive: boolean;
	regex: boolean;
	term: string;
}

export interface ConsoleSearchResults {
	/** Matches in the buffer (0 when none; capped by the addon's highlight limit). */
	count: number;
	/** 0-based index of the active match; -1 when none is active. */
	index: number;
}

/** Imperative search handle the console tab drives (Ctrl/Cmd+F bar). */
export interface ConsoleSearchController {
	clear: () => void;
	/** `incremental` keeps the current match while typing extends it. */
	findNext: (query: ConsoleSearchQuery, incremental?: boolean) => boolean;
	findPrevious: (query: ConsoleSearchQuery) => boolean;
	onResults: (listener: (results: ConsoleSearchResults) => void) => () => void;
}

function searchOptions(
	query: ConsoleSearchQuery,
	incremental: boolean
): ISearchOptions {
	return {
		caseSensitive: query.caseSensitive,
		decorations: SEARCH_DECORATIONS,
		incremental,
		regex: query.regex,
	};
}

/** Text size of the console when the user never changed it. */
const DEFAULT_FONT_SIZE = 13;

function toTerminalText(
	lines: string[],
	formatLine?: (line: string) => string
): string {
	return lines
		.map((raw) => {
			const line = formatLine ? formatLine(raw) : raw;
			return `${line.replace(NEWLINES, "\r\n")}\r\n`;
		})
		.join("");
}

export interface XtermViewProps {
	className?: string;
	/** Text size in pixels. */
	fontSize?: number;
	/**
	 * Turns a raw console line into what the terminal shows (level colours,
	 * hidden timestamps). A new function redraws the whole buffer.
	 */
	formatLine?: (line: string) => string;
	/** Told when the view starts or stops following the newest line. */
	onFollowChange?: (following: boolean) => void;
	/** Receives the search handle once the terminal is open (null on unmount). */
	onSearchReady?: (search: ConsoleSearchController | null) => void;
	/** Bumped to scroll to the newest line. */
	scrollRequest?: number;
	/** Subscribe to console events (from the shared panel socket). */
	subscribe: (listener: ConsoleListener) => () => void;
}

/**
 * xterm.js view of the game console. Rendered client-only (imported via
 * next/dynamic with ssr: false). ANSI colors in lines are passed through.
 */
export default function XtermView({
	subscribe,
	className,
	fontSize = DEFAULT_FONT_SIZE,
	formatLine,
	onFollowChange,
	onSearchReady,
	scrollRequest = 0,
}: XtermViewProps) {
	const containerRef = useRef<HTMLDivElement>(null);
	const termRef = useRef<Terminal | null>(null);
	const fitRef = useRef<(() => void) | null>(null);
	const onSearchReadyRef = useRef(onSearchReady);
	const onFollowChangeRef = useRef(onFollowChange);
	const initialFontSizeRef = useRef(fontSize);
	useEffect(() => {
		onSearchReadyRef.current = onSearchReady;
		onFollowChangeRef.current = onFollowChange;
	}, [onFollowChange, onSearchReady]);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}
		const term = new Terminal({
			// The search addon's match decorations use the decoration API.
			allowProposedApi: true,
			convertEol: false,
			cursorBlink: false,
			cursorStyle: "bar",
			disableStdin: true,
			fontFamily:
				'ui-monospace, SFMono-Regular, "JetBrains Mono", Menlo, Consolas, monospace',
			fontSize: initialFontSizeRef.current,
			lineHeight: 1.25,
			scrollback: CONSOLE_BUFFER_LINES,
			theme: THEME,
		});
		const fit = new FitAddon();
		term.loadAddon(fit);
		term.loadAddon(
			new WebLinksAddon((_event, uri) => {
				window.open(uri, "_blank", "noopener,noreferrer");
			})
		);
		const search = new SearchAddon();
		term.loadAddon(search);
		term.open(container);
		onSearchReadyRef.current?.({
			clear: () => search.clearDecorations(),
			findNext: (query, incremental = false) =>
				query.term
					? search.findNext(query.term, searchOptions(query, incremental))
					: false,
			findPrevious: (query) =>
				query.term
					? search.findPrevious(query.term, searchOptions(query, false))
					: false,
			onResults: (listener) => {
				const subscription = search.onDidChangeResults((event) =>
					listener({ count: event.resultCount, index: event.resultIndex })
				);
				return () => subscription.dispose();
			},
		});

		const safeFit = () => {
			try {
				if (container.clientWidth > 0 && container.clientHeight > 0) {
					fit.fit();
				}
			} catch {
				// Terminal not attached yet.
			}
		};
		safeFit();
		const observer = new ResizeObserver(() => safeFit());
		observer.observe(container);
		termRef.current = term;
		fitRef.current = safeFit;

		// The terminal follows the newest line until the user scrolls up; the
		// console shows a "new lines" button while it does not.
		let following = true;
		let frame = 0;
		const checkFollow = () => {
			frame = 0;
			const buffer = term.buffer.active;
			const next = buffer.viewportY >= buffer.baseY;
			if (next !== following) {
				following = next;
				onFollowChangeRef.current?.(next);
			}
		};
		const scheduleCheck = () => {
			if (!frame) {
				frame = window.requestAnimationFrame(checkFollow);
			}
		};
		const scrollSubscription = term.onScroll(scheduleCheck);
		const writeSubscription = term.onWriteParsed(scheduleCheck);
		container.addEventListener("wheel", scheduleCheck, { passive: true });
		container.addEventListener("pointerup", scheduleCheck);
		container.addEventListener("keyup", scheduleCheck);
		onFollowChangeRef.current?.(true);

		return () => {
			onSearchReadyRef.current?.(null);
			termRef.current = null;
			fitRef.current = null;
			if (frame) {
				window.cancelAnimationFrame(frame);
			}
			scrollSubscription.dispose();
			writeSubscription.dispose();
			container.removeEventListener("wheel", scheduleCheck);
			container.removeEventListener("pointerup", scheduleCheck);
			container.removeEventListener("keyup", scheduleCheck);
			observer.disconnect();
			term.dispose();
		};
	}, []);

	// The stream. Subscribing hands over the whole buffer first, so a new
	// `formatLine` (timestamps on or off) redraws every line.
	useEffect(() => {
		const term = termRef.current;
		if (!term) {
			return;
		}
		let disposed = false;
		const unsubscribe = subscribe((event) => {
			if (disposed || termRef.current !== term) {
				return;
			}
			if (event.type === "append") {
				term.write(toTerminalText(event.lines, formatLine));
				return;
			}
			// Reset via the RIS escape sequence (not term.reset()) so it goes
			// through xterm's async write queue and stays ordered with appends.
			// xterm parses large writes in batches without blocking the UI.
			term.write(`${FULL_RESET}${toTerminalText(event.lines, formatLine)}`);
		});
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, [formatLine, subscribe]);

	useEffect(() => {
		const term = termRef.current;
		if (term && term.options.fontSize !== fontSize) {
			term.options.fontSize = fontSize;
			fitRef.current?.();
		}
	}, [fontSize]);

	useEffect(() => {
		if (scrollRequest > 0) {
			termRef.current?.scrollToBottom();
		}
	}, [scrollRequest]);

	return (
		<div
			className={className}
			ref={containerRef}
			style={{ backgroundColor: THEME.background }}
		/>
	);
}
