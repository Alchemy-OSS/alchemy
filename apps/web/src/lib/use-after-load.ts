import { startTransition, useEffect, useState } from "react";

/** How long to wait where the browser cannot say when it is idle (Safari). */
const FALLBACK_MS = 200;

/**
 * False on the server and while the page loads, true once the page has
 * loaded and the browser is idle. For parts nobody can see at first, such as
 * the far end of a long sideways row: they stay out of the page's HTML and
 * out of the work that makes it respond (#56).
 */
export function useAfterLoad(): boolean {
	const [loaded, setLoaded] = useState(false);

	useEffect(() => {
		const show = () => startTransition(() => setLoaded(true));
		const hasIdle = typeof window.requestIdleCallback === "function";
		let handle: number | null = null;
		const schedule = () => {
			handle = hasIdle
				? window.requestIdleCallback(show)
				: window.setTimeout(show, FALLBACK_MS);
		};
		if (document.readyState === "complete") {
			schedule();
		} else {
			window.addEventListener("load", schedule, { once: true });
		}
		return () => {
			window.removeEventListener("load", schedule);
			if (handle === null) {
				return;
			}
			if (hasIdle) {
				window.cancelIdleCallback(handle);
			} else {
				window.clearTimeout(handle);
			}
		};
	}, []);

	return loaded;
}
