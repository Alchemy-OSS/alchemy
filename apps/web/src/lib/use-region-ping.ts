"use client";

import type { LocationInfo } from "@alchemy/shared/plans";
import { useEffect, useSyncExternalStore } from "react";

import {
	createPingStore,
	type PingCache,
	type PingStorage,
} from "@/lib/region-ping";

type Pingable = Pick<LocationInfo, "pingUrl">;

function sessionStore(): PingStorage | null {
	try {
		return window.sessionStorage;
	} catch {
		return null;
	}
}

/** One store per page load: each region is measured at most once. */
const store = createPingStore({
	deps: {
		fetch: (url, init) => fetch(url, init),
		now: () => performance.now(),
	},
	storage: sessionStore,
});

const NONE: PingCache = Object.freeze({});
const serverSnapshot = () => NONE;

/**
 * #83: this browser's delay to each of `locations`, by ping address, filled
 * in as the measurements land in the background. A region without a figure
 * (no ping address, not measured yet or failed) is simply missing.
 */
export function useRegionPings(
	locations: readonly (Pingable | undefined)[]
): PingCache {
	const pings = useSyncExternalStore(
		store.subscribe,
		store.snapshot,
		serverSnapshot
	);
	const urls = locations
		.flatMap((location) => (location?.pingUrl ? [location.pingUrl] : []))
		.join(" ");
	useEffect(() => {
		if (urls) {
			store.request(urls.split(" "));
		}
	}, [urls]);
	return pings;
}

/** This browser's delay to one location in ms; undefined while unknown. */
export function useRegionPing(
	location: Pingable | undefined
): number | undefined {
	const pings = useRegionPings([location]);
	return location?.pingUrl ? pings[location.pingUrl] : undefined;
}
