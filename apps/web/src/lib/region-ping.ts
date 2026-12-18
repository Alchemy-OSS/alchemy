/**
 * #83: the delay from this browser to each region. Every region with a
 * ping address (`LocationInfo.pingUrl`) is timed with a few small `GET`s,
 * one after another so the later ones reuse the connection, and the lowest
 * counts: the first try also pays for DNS, TCP and TLS. The ping hosts send
 * no CORS headers, so the request is `no-cors`: its answer is opaque, but
 * it resolves once the response arrives, which is all the timing needs.
 *
 * Results are kept for the browser session (sessionStorage), keyed by ping
 * address. A region whose tries all fail shows nothing, and is tried again
 * only on the next page load.
 */

/** Requests per region; the first one sets up the connection. */
export const PING_TRIES = 4;
/** A try slower than this counts as failed. */
export const PING_TIMEOUT_MS = 3000;
/** Regions measured at the same time (the rest wait their turn). */
export const PING_CONCURRENCY = 3;
export const PING_CACHE_KEY = "alchemy.region-ping.v1";

/** Delays in whole milliseconds, by ping address. */
export type PingCache = Readonly<Record<string, number>>;

export interface PingDeps {
	fetch: (url: string, init: RequestInit) => Promise<unknown>;
	now: () => number;
}

export interface PingStorage {
	getItem: (key: string) => string | null;
	setItem: (key: string, value: string) => void;
}

const EMPTY: PingCache = Object.freeze({});

/** One timed request: its time in ms, or null when it failed or took too long. */
export async function timeOnce(
	url: string,
	deps: PingDeps,
	timeoutMs = PING_TIMEOUT_MS
): Promise<number | null> {
	const start = deps.now();
	try {
		await deps.fetch(url, {
			cache: "no-store",
			credentials: "omit",
			mode: "no-cors",
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch {
		return null;
	}
	const elapsed = deps.now() - start;
	return elapsed > timeoutMs ? null : elapsed;
}

/** The lowest of `tries` timed requests, rounded; null when every try failed. */
export async function measurePing(
	url: string,
	deps: PingDeps,
	tries = PING_TRIES
): Promise<number | null> {
	let best: number | null = null;
	for (let i = 0; i < tries; i += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: one try after another, so later ones reuse the connection.
		const ms = await timeOnce(url, deps);
		if (ms !== null && (best === null || ms < best)) {
			best = ms;
		}
	}
	return best === null ? null : Math.max(1, Math.round(best));
}

/** The session's saved delays; anything unreadable is left out. */
export function readPingCache(storage: PingStorage | null): PingCache {
	try {
		const parsed: unknown = JSON.parse(
			storage?.getItem(PING_CACHE_KEY) ?? "{}"
		);
		if (!parsed || typeof parsed !== "object") {
			return EMPTY;
		}
		return Object.fromEntries(
			Object.entries(parsed).filter(
				([, ms]) => typeof ms === "number" && Number.isFinite(ms) && ms > 0
			)
		);
	} catch {
		return EMPTY;
	}
}

function writePingCache(storage: PingStorage | null, cache: PingCache) {
	try {
		storage?.setItem(PING_CACHE_KEY, JSON.stringify(cache));
	} catch {
		// Storage full or blocked: the delays stay for this page only.
	}
}

/**
 * The location with the lowest delay among `locations`; null while fewer
 * than two have one (one figure has nothing to be closest against).
 */
export function closestLocation(
	locations: readonly { id: string; pingUrl?: string }[],
	pings: PingCache
): string | null {
	const measured = locations.flatMap((location) => {
		const ms = location.pingUrl ? pings[location.pingUrl] : undefined;
		return ms === undefined ? [] : [{ id: location.id, ms }];
	});
	if (measured.length < 2) {
		return null;
	}
	return measured.reduce((best, next) => (next.ms < best.ms ? next : best)).id;
}

export interface PingStore {
	/** Resolves once nothing is queued or measuring (tests). */
	idle: () => Promise<void>;
	/** Measures the addresses not yet known or tried on this page. */
	request: (urls: readonly string[]) => void;
	snapshot: () => PingCache;
	subscribe: (listener: () => void) => () => void;
}

/** The page's delays: read from the session, measured once per page load. */
export function createPingStore({
	concurrency = PING_CONCURRENCY,
	deps,
	storage,
	tries = PING_TRIES,
}: {
	concurrency?: number;
	deps: PingDeps;
	storage: () => PingStorage | null;
	tries?: number;
}): PingStore {
	let pings: PingCache | null = null;
	const listeners = new Set<() => void>();
	const started = new Set<string>();
	const queue: string[] = [];
	let running = 0;
	let idleWaiters: (() => void)[] = [];
	const emit = () => {
		for (const listener of listeners) {
			listener();
		}
	};
	const settleIdle = () => {
		if (running === 0 && queue.length === 0) {
			const waiters = idleWaiters;
			idleWaiters = [];
			for (const resolve of waiters) {
				resolve();
			}
		}
	};
	const load = (): PingCache => {
		pings ??= readPingCache(storage());
		return pings;
	};
	const pump = () => {
		while (running < concurrency && queue.length > 0) {
			const url = queue.shift() as string;
			running += 1;
			measurePing(url, deps, tries)
				.then((ms) => {
					if (ms !== null) {
						// Another tab may have saved delays since: keep them too.
						pings = { ...readPingCache(storage()), ...load(), [url]: ms };
						writePingCache(storage(), pings);
						emit();
					}
				})
				.finally(() => {
					running -= 1;
					pump();
					settleIdle();
				});
		}
	};
	return {
		idle: () =>
			new Promise<void>((resolve) => {
				idleWaiters.push(resolve);
				settleIdle();
			}),
		request: (urls) => {
			const first = pings === null;
			const known = load();
			for (const url of urls) {
				if (known[url] === undefined && !started.has(url)) {
					started.add(url);
					queue.push(url);
				}
			}
			if (first && Object.keys(known).length > 0) {
				emit();
			}
			pump();
		},
		snapshot: () => pings ?? EMPTY,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

/** "about 40 ms" (the deploy page). */
export function pingText(ms: number): string {
	return `about ${ms} ms`;
}
