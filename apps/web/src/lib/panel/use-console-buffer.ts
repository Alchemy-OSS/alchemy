"use client";

import { useCallback, useMemo, useRef } from "react";

import {
	formatLocalEcho,
	mergeConsoleHistory,
	scrollbackToShow,
} from "./console";

/** Lines of console scrollback kept in the browser. */
export const CONSOLE_BUFFER_LINES = 5000;

export type ConsoleEvent =
	/** `now`: the user asked for it, so a paused console shows it too. */
	| { type: "reset"; lines: string[]; now?: boolean }
	| { type: "append"; lines: string[] };
export type ConsoleListener = (event: ConsoleEvent) => void;

export interface ConsoleBuffer {
	/** Add lines at the end, dropping the oldest past the limit. */
	append: (lines: string[]) => void;
	/** Clear the local buffer (does not affect the server). */
	clear: () => void;
	/** Append a local echo of a sent command (`> cmd`, dimmed). */
	echo: (command: string) => void;
	/** Snapshot of the current buffer. */
	getLines: () => string[];
	/** Merge a longer server history in front of the buffer. */
	loadHistory: (history: string[]) => void;
	/** Replace the buffer with the newest lines of a full scrollback, unless that is empty. */
	replace: (lines: string[]) => void;
	/** Subscribe to output. The listener first receives a "reset" with the current buffer. */
	subscribe: (listener: ConsoleListener) => () => void;
}

/**
 * The console scrollback of one panel, kept in a ref so new lines do not
 * re-render the panel, with listeners that each view subscribes.
 */
export function useConsoleBuffer(): ConsoleBuffer {
	const linesRef = useRef<string[]>([]);
	const listenersRef = useRef(new Set<ConsoleListener>());

	const emit = useCallback((event: ConsoleEvent) => {
		for (const listener of listenersRef.current) {
			listener(event);
		}
	}, []);

	const reset = useCallback(
		(lines: string[], now = false) => {
			linesRef.current = lines;
			emit({ lines, now, type: "reset" });
		},
		[emit]
	);

	const append = useCallback(
		(lines: string[]) => {
			if (lines.length === 0) {
				return;
			}
			const next = linesRef.current.concat(lines);
			linesRef.current =
				next.length > CONSOLE_BUFFER_LINES
					? next.slice(next.length - CONSOLE_BUFFER_LINES)
					: next;
			emit({ lines, type: "append" });
		},
		[emit]
	);

	const replace = useCallback(
		(lines: string[]) =>
			reset(scrollbackToShow(linesRef.current, lines, CONSOLE_BUFFER_LINES)),
		[reset]
	);

	const loadHistory = useCallback(
		(history: string[]) =>
			reset(
				mergeConsoleHistory(history, linesRef.current, CONSOLE_BUFFER_LINES),
				true
			),
		[reset]
	);

	const clear = useCallback(() => reset([], true), [reset]);

	const echo = useCallback(
		(command: string) => append([formatLocalEcho(command)]),
		[append]
	);

	const getLines = useCallback(() => linesRef.current, []);

	const subscribe = useCallback((listener: ConsoleListener) => {
		listenersRef.current.add(listener);
		listener({ lines: linesRef.current, type: "reset" });
		return () => {
			listenersRef.current.delete(listener);
		};
	}, []);

	return useMemo(
		() => ({ append, clear, echo, getLines, loadHistory, replace, subscribe }),
		[append, clear, echo, getLines, loadHistory, replace, subscribe]
	);
}
