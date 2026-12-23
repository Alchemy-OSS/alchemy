"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;
const inBrowser = () => true;
const onServer = () => false;

/**
 * False on the server and while React takes over the server's HTML, true
 * right after. For parts that React takes over late (behind a `Suspense` or
 * `dynamic`): the session and the account may be known by then, and drawing
 * them at once would not match the HTML.
 */
export function useHydrated(): boolean {
	return useSyncExternalStore(subscribe, inBrowser, onServer);
}
