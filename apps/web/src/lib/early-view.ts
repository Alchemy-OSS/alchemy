import { useEffect, useLayoutEffect } from "react";

/**
 * The first look at a signed-in page before its scripts have loaded (#130).
 * On a slow phone those take six seconds more than the answer they show, so
 * a small inline script (components/early-view) draws the answer at once.
 * The page takes its place as soon as it has the same data.
 */

/** Where the inline script says that it drew something. */
export const EARLY_VIEW_KEY = "__alchemyEarlyView";

interface EarlyViewState {
	/** Console lines it was given, for the console to start with. */
	lines?: string[];
	/** Whose lines they are. */
	server?: string;
	shown?: boolean;
}

interface EarlyViewWindow {
	[EARLY_VIEW_KEY]?: EarlyViewState;
}

const listeners = new Set<() => void>();

function state(): EarlyViewState | undefined {
	return (globalThis as unknown as EarlyViewWindow)[EARLY_VIEW_KEY];
}

/** Whether the early view is on the screen. */
export function earlyViewShown(): boolean {
	return state()?.shown === true;
}

export function onEarlyViewChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Takes the early view away. */
export function endEarlyView(): void {
	const current = state();
	if (!current?.shown) {
		return;
	}
	current.shown = false;
	for (const listener of listeners) {
		listener();
	}
}

/** The console lines of `server` the early view was given, once. */
export function takeEarlyConsole(server: string): string[] | null {
	const current = state();
	if (!current?.lines || current.server !== server) {
		return null;
	}
	const { lines } = current;
	current.lines = undefined;
	return lines;
}

/**
 * The page has what the early view shows, or an error to show instead: it
 * takes over in the same frame. Also when the page is left.
 */
export function useEndEarlyView(ready: boolean): void {
	useLayoutEffect(() => {
		if (ready) {
			endEarlyView();
		}
	}, [ready]);
	useLayoutEffect(() => endEarlyView, []);
}

/** Starts the console with the lines the early view already showed. */
export function useEarlyConsole(
	server: string,
	show: (lines: string[]) => void
): void {
	useEffect(() => {
		const lines = takeEarlyConsole(server);
		if (lines) {
			show(lines);
		}
	}, [server, show]);
}
