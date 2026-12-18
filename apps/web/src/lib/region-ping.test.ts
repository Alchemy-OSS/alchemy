/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	closestLocation,
	createPingStore,
	measurePing,
	PING_CACHE_KEY,
	PING_TIMEOUT_MS,
	type PingDeps,
	pingText,
	readPingCache,
	timeOnce,
} from "./region-ping";

const SEA = "https://southeastasia.api.cognitive.microsoft.com/";
const WEU = "https://westeurope.api.cognitive.microsoft.com/";

/**
 * A fake network on a fake clock: each request to a URL takes the next of
 * its listed durations (null: the request fails), and moves the clock on.
 */
function fakeNetwork(plan: Record<string, (number | null)[]>) {
	let clock = 0;
	const calls: { init: RequestInit; url: string }[] = [];
	const deps: PingDeps = {
		fetch: (url, init) => {
			calls.push({ init, url });
			const next = plan[url]?.shift();
			if (next === undefined || next === null) {
				return Promise.reject(new TypeError("Failed to fetch"));
			}
			clock += next;
			return Promise.resolve({});
		},
		now: () => clock,
	};
	return { calls, deps };
}

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
	};
}

describe("measurePing", () => {
	test("keeps the lowest of the tries, rounded", async () => {
		const { calls, deps } = fakeNetwork({ [SEA]: [140.2, 12.6, 9.4, 11] });
		expect(await measurePing(SEA, deps, 4)).toBe(9);
		expect(calls).toHaveLength(4);
		expect(calls[0]?.init).toMatchObject({
			cache: "no-store",
			mode: "no-cors",
		});
	});

	test("skips failed tries and gives null when every try fails", async () => {
		const some = fakeNetwork({ [SEA]: [null, 30, null, 25] });
		expect(await measurePing(SEA, some.deps, 4)).toBe(25);
		const none = fakeNetwork({ [SEA]: [null, null, null] });
		expect(await measurePing(SEA, none.deps, 3)).toBeNull();
	});

	test("a try slower than the timeout counts as failed", async () => {
		const { deps } = fakeNetwork({ [SEA]: [PING_TIMEOUT_MS + 1] });
		expect(await timeOnce(SEA, deps)).toBeNull();
	});
});

describe("ping cache", () => {
	test("reads only positive numbers and survives junk", () => {
		const storage = memoryStorage({
			[PING_CACHE_KEY]: JSON.stringify({ [SEA]: 9, [WEU]: "x", z: -1 }),
		});
		expect(readPingCache(storage)).toEqual({ [SEA]: 9 });
		expect(readPingCache(memoryStorage({ [PING_CACHE_KEY]: "{" }))).toEqual({});
		expect(readPingCache(null)).toEqual({});
		const throwing = {
			getItem: () => {
				throw new Error("blocked");
			},
			setItem: () => undefined,
		};
		expect(readPingCache(throwing)).toEqual({});
	});
});

describe("createPingStore", () => {
	test("measures each address once and saves the result for the session", async () => {
		const storage = memoryStorage();
		const net = fakeNetwork({ [SEA]: [50, 8, 9], [WEU]: [400, 180, 181] });
		// One at a time: the fake network has a single clock.
		const store = createPingStore({
			concurrency: 1,
			deps: net.deps,
			storage: () => storage,
			tries: 3,
		});
		let updates = 0;
		store.subscribe(() => {
			updates += 1;
		});
		store.request([SEA, WEU]);
		store.request([SEA]);
		await store.idle();
		expect(store.snapshot()).toEqual({ [SEA]: 8, [WEU]: 180 });
		expect(net.calls).toHaveLength(6);
		expect(updates).toBe(2);
		expect(JSON.parse(storage.data.get(PING_CACHE_KEY) ?? "")).toEqual({
			[SEA]: 8,
			[WEU]: 180,
		});

		// A later page load in the same session uses the saved figures.
		const again = fakeNetwork({});
		const next = createPingStore({ deps: again.deps, storage: () => storage });
		next.request([SEA, WEU]);
		await next.idle();
		expect(next.snapshot()).toEqual({ [SEA]: 8, [WEU]: 180 });
		expect(again.calls).toHaveLength(0);
	});

	test("a failed region shows nothing and is not retried on the same page", async () => {
		const storage = memoryStorage();
		const net = fakeNetwork({ [SEA]: [null, null], [WEU]: [190, 185] });
		const store = createPingStore({
			concurrency: 1,
			deps: net.deps,
			storage: () => storage,
			tries: 2,
		});
		store.request([SEA, WEU]);
		await store.idle();
		store.request([SEA]);
		await store.idle();
		expect(store.snapshot()).toEqual({ [WEU]: 185 });
		expect(net.calls.filter((call) => call.url === SEA)).toHaveLength(2);
		expect(storage.data.get(PING_CACHE_KEY)).not.toContain(SEA);
	});

	test("runs no more regions at once than its concurrency", async () => {
		let inFlight = 0;
		let most = 0;
		const urls = ["a", "b", "c", "d", "e"].map((id) => `https://${id}.test/`);
		const store = createPingStore({
			concurrency: 2,
			deps: {
				fetch: async () => {
					inFlight += 1;
					most = Math.max(most, inFlight);
					await Promise.resolve();
					inFlight -= 1;
				},
				now: () => 0,
			},
			storage: () => null,
			tries: 1,
		});
		store.request(urls);
		await store.idle();
		expect(most).toBe(2);
		expect(Object.keys(store.snapshot())).toHaveLength(5);
	});
});

describe("closestLocation", () => {
	const sea = { id: "southeastasia", pingUrl: SEA };
	const weu = { id: "westeurope", pingUrl: WEU };

	test("picks the lowest delay once two regions have one", () => {
		expect(closestLocation([sea, weu], { [SEA]: 9, [WEU]: 180 })).toBe(
			"southeastasia"
		);
		expect(closestLocation([sea, weu], { [WEU]: 180 })).toBeNull();
		expect(closestLocation([{ id: "hel1" }, weu], { [WEU]: 180 })).toBeNull();
	});

	test("words the figure", () => {
		expect(pingText(42)).toBe("about 42 ms");
	});
});
