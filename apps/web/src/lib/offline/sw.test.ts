import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { OFFLINE_FONT_PATH, OFFLINE_PATH, REFRESH_MESSAGE } from "./protocol";

// Runs the real public/sw.js against a fake worker scope.
const SOURCE = readFileSync(
	join(import.meta.dir, "../../../public/sw.js"),
	"utf8"
);
const ORIGIN = "https://panel.example";
const FONT_URL = `${ORIGIN}/_next/static/media/abc123-s.p.woff2`;

interface FakeRequest {
	method: string;
	mode: string;
	url: string;
}
type Listener = (event: Record<string, unknown>) => void;

class WorkerRequest extends Request {
	constructor(input: string, init?: RequestInit) {
		super(new URL(input, ORIGIN), init);
	}
}

function keyOf(request: string | { url: string }): string {
	return new URL(typeof request === "string" ? request : request.url, ORIGIN)
		.href;
}

function loadWorker(network: (request: { url: string }) => Promise<Response>) {
	const stores = new Map<string, Map<string, Response>>();
	const fetched: string[] = [];
	const doFetch = (input: string | { url: string }) => {
		const url = keyOf(input);
		fetched.push(url);
		return network({ url });
	};
	const caches = {
		delete: (name: string) => Promise.resolve(stores.delete(name)),
		keys: () => Promise.resolve([...stores.keys()]),
		open: (name: string) => {
			const store = stores.get(name) ?? new Map<string, Response>();
			stores.set(name, store);
			return Promise.resolve({
				add: async (input: { url: string }) => {
					const response = await doFetch(input);
					if (!response.ok) {
						throw new Error("add failed");
					}
					store.set(keyOf(input), response);
				},
				match: async (input: string | { url: string }) =>
					store.get(keyOf(input))?.clone(),
				put: (input: string | { url: string }, response: Response) => {
					store.set(keyOf(input), response);
					return Promise.resolve();
				},
			});
		},
	};
	const listeners = new Map<string, Listener>();
	const self = {
		addEventListener: (type: string, listener: Listener) =>
			listeners.set(type, listener),
		clients: { claim: async () => undefined },
		location: { origin: ORIGIN },
		skipWaiting: async () => undefined,
	};
	new Function("self", "caches", "fetch", "Request", SOURCE)(
		self,
		caches,
		doFetch,
		WorkerRequest
	);

	async function lifecycle(
		type: "activate" | "install" | "message",
		data?: unknown
	) {
		let done: Promise<unknown> = Promise.resolve();
		listeners.get(type)?.({
			data,
			waitUntil: (p: Promise<unknown>) => {
				done = p;
			},
		});
		await done;
	}

	/** The response the worker gives, or null when it leaves the request alone. */
	async function request(req: FakeRequest): Promise<Response | null> {
		let answer: Promise<Response> | null = null;
		listeners.get("fetch")?.({
			request: req,
			respondWith: (p: Promise<Response>) => {
				answer = p;
			},
		});
		return answer ? await answer : null;
	}

	return { fetched, lifecycle, request, stores };
}

const OFFLINE_HTML = "<!doctype html><title>Offline</title>";

function onlineNetwork(request: { url: string }): Promise<Response> {
	if (request.url === `${ORIGIN}${OFFLINE_PATH}`) {
		return Promise.resolve(new Response(OFFLINE_HTML));
	}
	if (request.url === FONT_URL) {
		return Promise.resolve(new Response("woff2-bytes"));
	}
	return Promise.resolve(new Response(`live ${request.url}`));
}

const offlineNetwork = () => Promise.reject(new TypeError("Failed to fetch"));

function nav(path: string, origin = ORIGIN): FakeRequest {
	return { method: "GET", mode: "navigate", url: `${origin}${path}` };
}

async function installedWorker() {
	let online = true;
	const worker = loadWorker((request) =>
		online ? onlineNetwork(request) : offlineNetwork()
	);
	await worker.lifecycle("install");
	await worker.lifecycle("activate");
	return {
		...worker,
		goOffline: () => {
			online = false;
		},
	};
}

describe("offline worker", () => {
	test("shares its paths and message with protocol.ts", () => {
		expect(SOURCE).toContain(`const OFFLINE_PATH = "${OFFLINE_PATH}";`);
		expect(SOURCE).toContain(
			`const OFFLINE_FONT_PATH = "${OFFLINE_FONT_PATH}";`
		);
		expect(SOURCE).toContain(`const REFRESH_MESSAGE = "${REFRESH_MESSAGE}";`);
	});

	test("install caches only the offline page; activate drops older versions", async () => {
		const worker = loadWorker(onlineNetwork);
		worker.stores.set("alchemy-offline-v0", new Map());
		worker.stores.set("someone-else", new Map());
		await worker.lifecycle("install");
		await worker.lifecycle("activate");
		expect([...worker.stores.keys()].sort()).toEqual([
			"alchemy-offline-v1",
			"someone-else",
		]);
		expect([
			...(worker.stores.get("alchemy-offline-v1")?.keys() ?? []),
		]).toEqual([`${ORIGIN}${OFFLINE_PATH}`]);
	});

	test("navigations go to the network while online, errors included", async () => {
		const worker = loadWorker((request) =>
			request.url.endsWith("/broken")
				? Promise.resolve(new Response("boom", { status: 500 }))
				: onlineNetwork(request)
		);
		await worker.lifecycle("install");
		expect(await (await worker.request(nav("/dashboard")))?.text()).toBe(
			`live ${ORIGIN}/dashboard`
		);
		const broken = await worker.request(nav("/broken"));
		expect(broken?.status).toBe(500);
	});

	test("a failed navigation shows the offline page", async () => {
		const worker = await installedWorker();
		worker.goOffline();
		const response = await worker.request(nav("/servers/abc?tab=console"));
		expect(await response?.text()).toBe(OFFLINE_HTML);
	});

	test("leaves API, RSC, assets, posts and other origins to the browser", async () => {
		const worker = await installedWorker();
		worker.goOffline();
		const untouched: FakeRequest[] = [
			{ method: "GET", mode: "cors", url: `${ORIGIN}/servers/abc?_rsc=1x` },
			{ method: "GET", mode: "cors", url: `${ORIGIN}/api/servers` },
			{ method: "GET", mode: "cors", url: "https://api.example/servers" },
			{
				method: "GET",
				mode: "no-cors",
				url: `${ORIGIN}/_next/static/chunks/a.js`,
			},
			{ method: "GET", mode: "cors", url: `${ORIGIN}/version.json` },
			{ method: "POST", mode: "navigate", url: `${ORIGIN}/login` },
			nav("/api/auth/callback/github?code=x"),
			nav("/api"),
			nav("/_next/image?url=x"),
			nav("/login", "https://elsewhere.example"),
		];
		const results = await Promise.all(
			untouched.map((req) => worker.request(req))
		);
		for (const result of results) {
			expect(result).toBeNull();
		}
	});

	test("keeps the site's font for the offline page, from this origin only", async () => {
		const worker = await installedWorker();
		await worker.lifecycle("message", {
			build: "abc",
			font: "https://evil.example/_next/static/media/x.woff2",
			type: REFRESH_MESSAGE,
		});
		await worker.lifecycle("message", {
			build: "abc",
			font: `${ORIGIN}/sw.js`,
			type: REFRESH_MESSAGE,
		});
		expect(worker.fetched).not.toContain(
			"https://evil.example/_next/static/media/x.woff2"
		);
		await worker.lifecycle("message", {
			build: "abc",
			font: FONT_URL,
			type: REFRESH_MESSAGE,
		});
		worker.goOffline();
		const font = await worker.request({
			method: "GET",
			mode: "cors",
			url: `${ORIGIN}${OFFLINE_FONT_PATH}`,
		});
		expect(await font?.text()).toBe("woff2-bytes");
		expect(font?.headers.get("Content-Type")).toBe("font/woff2");
	});

	test("refetches the offline page once per build", async () => {
		const worker = await installedWorker();
		const count = () =>
			worker.fetched.filter((url) => url === `${ORIGIN}${OFFLINE_PATH}`).length;
		const before = count();
		await worker.lifecycle("message", {
			build: "b1",
			font: null,
			type: REFRESH_MESSAGE,
		});
		await worker.lifecycle("message", {
			build: "b1",
			font: null,
			type: REFRESH_MESSAGE,
		});
		expect(count()).toBe(before + 1);
		await worker.lifecycle("message", {
			build: "b2",
			font: null,
			type: REFRESH_MESSAGE,
		});
		expect(count()).toBe(before + 2);
	});

	test("ignores unrelated messages", async () => {
		const worker = await installedWorker();
		const before = worker.fetched.length;
		await worker.lifecycle("message", { type: "something-else" });
		await worker.lifecycle("message", "hello");
		expect(worker.fetched.length).toBe(before);
	});
});
