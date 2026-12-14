import { useSyncExternalStore } from "react";

const MOBILE_BREAKPOINT = 768;

/** Phones: narrower than 768px. iPad portrait and wider count as desktop. */
export const PHONE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

function subscribe(onChange: () => void): () => void {
	const mql = window.matchMedia(PHONE_QUERY);
	mql.addEventListener("change", onChange);
	return () => mql.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
	return window.matchMedia(PHONE_QUERY).matches;
}

function getServerSnapshot(): boolean {
	return false;
}

/**
 * True on a phone-width window. Read straight from the media query, so a
 * component that mounts after the first paint (a dialog opened later, a page
 * reached by client navigation) gets the right answer on its first render
 * and never swaps its shape on mount. Server render and hydration read
 * false, then update.
 */
export function useIsMobile(): boolean {
	return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
