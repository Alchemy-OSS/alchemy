"use client";

import { useEffect } from "react";

/**
 * Calls back when Back or Forward shows this page again as it was left
 * (back-forward cache). A normal load does not count. Returns the cleanup.
 */
export function onPageRestored(
	callback: () => void,
	target: Pick<
		EventTarget,
		"addEventListener" | "removeEventListener"
	> = window
): () => void {
	const onShow = (event: Event) => {
		if ((event as PageTransitionEvent).persisted) {
			callback();
		}
	};
	target.addEventListener("pageshow", onShow);
	return () => target.removeEventListener("pageshow", onShow);
}

/**
 * A button that stays busy until the browser has left for another site is
 * still busy when the reader comes Back: this is where it is freed. Pass a
 * stable callback.
 */
export function usePageRestored(callback: () => void) {
	useEffect(() => onPageRestored(callback), [callback]);
}
