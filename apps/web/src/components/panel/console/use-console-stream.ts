"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
	CONSOLE_VIEW_KEY,
	type ConsoleViewPrefs,
	DEFAULT_CONSOLE_VIEW,
	parseConsoleViewPrefs,
} from "@/lib/panel/console-view";
import { ConsoleGate } from "@/lib/panel/console-view-pause";
import type { ConsoleListener } from "@/lib/panel/use-console-buffer";

/** Text size, timestamps and line wrap of the console, kept in localStorage. */
export function useConsoleViewPrefs() {
	const [prefs, setPrefs] = useState<ConsoleViewPrefs>(DEFAULT_CONSOLE_VIEW);
	const prefsRef = useRef(prefs);
	useEffect(() => {
		try {
			const stored = parseConsoleViewPrefs(
				window.localStorage.getItem(CONSOLE_VIEW_KEY)
			);
			prefsRef.current = stored;
			setPrefs(stored);
		} catch {
			// Storage unavailable: the defaults apply.
		}
	}, []);
	const update = useCallback((patch: Partial<ConsoleViewPrefs>) => {
		const next = { ...prefsRef.current, ...patch };
		prefsRef.current = next;
		setPrefs(next);
		try {
			window.localStorage.setItem(CONSOLE_VIEW_KEY, JSON.stringify(next));
		} catch {
			// Storage unavailable: the choice lasts for this page view.
		}
	}, []);
	return { prefs, update };
}

/**
 * The console stream as the views read it: it can be paused, and it knows
 * whether the view follows the newest line and how many lines arrived since
 * it stopped.
 */
export function useConsoleStream(
	subscribeConsole: (listener: ConsoleListener) => () => void
) {
	const gate = useMemo(
		() => new ConsoleGate(subscribeConsole),
		[subscribeConsole]
	);
	const [paused, setPausedState] = useState(false);
	const [held, setHeld] = useState(0);
	const [following, setFollowing] = useState(true);
	const [unread, setUnread] = useState(0);
	const [scrollRequest, setScrollRequest] = useState(0);
	const followingRef = useRef<boolean>(true);
	const pausedRef = useRef<boolean>(false);

	useEffect(() => {
		// A new gate (the socket changed) takes over the current pause.
		gate.setPaused(pausedRef.current);
		return gate.onHeld(setHeld);
	}, [gate]);

	// Lines that arrived while the user was scrolled up to read.
	useEffect(
		() =>
			subscribeConsole((event) => {
				if (event.type === "reset") {
					setUnread(0);
				} else if (!followingRef.current) {
					setUnread((count) => count + event.lines.length);
				}
			}),
		[subscribeConsole]
	);

	const setPaused = useCallback(
		(next: boolean) => {
			pausedRef.current = next;
			gate.setPaused(next);
			setPausedState(next);
		},
		[gate]
	);
	const togglePaused = useCallback(
		() => setPaused(!pausedRef.current),
		[setPaused]
	);
	const onFollowChange = useCallback((next: boolean) => {
		followingRef.current = next;
		setFollowing(next);
		if (next) {
			setUnread(0);
		}
	}, []);
	/** Resume and scroll to the newest line. */
	const jumpToLatest = useCallback(() => {
		setPaused(false);
		setScrollRequest((count) => count + 1);
	}, [setPaused]);

	return {
		following,
		jumpToLatest,
		/** New lines the view has not shown or scrolled to yet. */
		newLines: paused ? held : unread,
		onFollowChange,
		paused,
		scrollRequest,
		setPaused,
		subscribe: gate.subscribe,
		togglePaused,
	};
}
