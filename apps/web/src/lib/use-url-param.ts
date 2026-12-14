"use client";

import { useCallback, useSyncExternalStore } from "react";

import { replaceAddress } from "@/lib/panel/address";
import { ADDRESS_EVENT, searchWith } from "@/lib/url-param";

function subscribe(onChange: () => void): () => void {
	window.addEventListener("popstate", onChange);
	window.addEventListener(ADDRESS_EVENT, onChange);
	return () => {
		window.removeEventListener("popstate", onChange);
		window.removeEventListener(ADDRESS_EVENT, onChange);
	};
}

function currentSearch(): string {
	return window.location.search;
}

/** The server renders every filter at its default, then the address wins. */
function serverSearch(): string {
	return "";
}

/**
 * One search param as state (lib/url-param.ts): read from the address, and
 * written back to it without a history step, so Back leaves the page rather
 * than undoing a filter. Reads the browser's address directly, which keeps
 * it usable on prerendered pages (no Suspense boundary needed).
 */
export function useUrlParam<T extends string>(
	name: string,
	parse: (raw: string | null) => T,
	fallback: T
): readonly [T, (next: T) => void] {
	const search = useSyncExternalStore(subscribe, currentSearch, serverSearch);
	const value = parse(new URLSearchParams(search).get(name));
	const setValue = useCallback(
		(next: T) => {
			const { hash, pathname, search: now } = window.location;
			replaceAddress(
				`${pathname}${searchWith(now, name, next, fallback)}${hash}`
			);
		},
		[fallback, name]
	);
	return [value, setValue] as const;
}
