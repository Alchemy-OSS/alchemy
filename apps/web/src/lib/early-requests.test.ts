/// <reference types="bun" />
import { afterEach, describe, expect, test } from "bun:test";

import { api } from "./api";
import { apiRequestTarget } from "./api-request";
import { EARLY_REQUESTS } from "./early-requests";
import {
	dropEarlyResponses,
	EARLY_RESPONSE_MS,
	EARLY_RESPONSES_KEY,
	type EarlyResponse,
} from "./early-responses";
import { SIGNED_IN_HINT_KEY } from "./signed-in-hint";

const SERVER_ID = "6b340f4c249f144d16336e0d";
const realFetch = globalThis.fetch;
type Early = Record<string, EarlyResponse | undefined>;

/** Runs the page's script; returns what it asked for and what it kept. */
function run(pathname: string, { answer = 200, signedIn = true } = {}) {
	const asked: { credentials?: string; url: string }[] = [];
	const page: Record<string, Early | undefined> = {};
	const fetchStub = (url: string, init: { credentials?: string }) => {
		asked.push({ credentials: init.credentials, url });
		return answer === 0
			? Promise.reject(new Error("offline"))
			: Promise.resolve(Response.json({ servers: [] }, { status: answer }));
	};
	const localStorage = {
		getItem: (key: string) =>
			signedIn && key === SIGNED_IN_HINT_KEY ? "1" : null,
	};
	new Function("localStorage", "location", "window", "fetch", EARLY_REQUESTS)(
		localStorage,
		{ pathname },
		page,
		fetchStub
	);
	return { asked, early: page[EARLY_RESPONSES_KEY] ?? {} };
}

/** Leaves `early` where the page's reads look, and counts their own requests. */
function onPage(early: Early): string[] {
	(globalThis as unknown as Record<string, Early>)[EARLY_RESPONSES_KEY] = early;
	const sent: string[] = [];
	globalThis.fetch = ((input: RequestInfo | URL) => {
		sent.push(String(input));
		return Promise.resolve(Response.json({ servers: [] }));
	}) as typeof fetch;
	return sent;
}

afterEach(() => {
	globalThis.fetch = realFetch;
	dropEarlyResponses();
});

describe("EARLY_REQUESTS", () => {
	test("asks for exactly what the page's own first read asks for", () => {
		const list = apiRequestTarget("GET", "/servers").url;
		const one = apiRequestTarget("GET", `/servers/${SERVER_ID}`).url;
		const by = (path: string) => run(path).asked;
		expect(by("/dashboard")).toEqual([{ credentials: "include", url: list }]);
		expect(by(`/servers/${SERVER_ID}`)).toEqual([
			{ credentials: "include", url: one },
		]);
		expect(by(`/servers/${SERVER_ID}/console`)).toEqual([
			{ credentials: "include", url: one },
		]);
	});

	test("asks for nothing signed out, elsewhere, or with an odd server id", () => {
		expect(run("/dashboard", { signedIn: false }).asked).toEqual([]);
		for (const path of ["/", "/pricing", "/servers/..", "/servers/x/y"]) {
			expect(run(path).asked).toEqual([]);
		}
	});
});

describe("the first read", () => {
	test("takes the early answer once, then asks the API", async () => {
		const sent = onPage(run("/dashboard").early);
		expect(await api.listServers()).toEqual({ servers: [] });
		expect(sent).toEqual([]);
		await api.listServers();
		expect(sent).toHaveLength(1);
	});

	test.each([0, 401, 500])(
		"asks itself when the early request failed (%d)",
		async (answer) => {
			const sent = onPage(run("/dashboard", { answer }).early);
			await api.listServers();
			expect(sent).toHaveLength(1);
		}
	);

	test("asks itself when the early answer is old", async () => {
		const { early } = run("/dashboard");
		for (const entry of Object.values(early)) {
			if (entry) {
				entry.at -= EARLY_RESPONSE_MS + 1;
			}
		}
		const sent = onPage(early);
		await api.listServers();
		expect(sent).toHaveLength(1);
	});

	test("asks itself after a change", async () => {
		const sent = onPage(run("/dashboard").early);
		await api.power(SERVER_ID, "stop");
		await api.listServers();
		expect(sent).toHaveLength(2);
	});
});
