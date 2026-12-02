import { describe, expect, test } from "bun:test";
import type { Auth } from "@alchemy/auth";
import { API_KEY_HEADER } from "@alchemy/shared/api-keys";

import { lookupSession } from "../src/lib/request-session";
import { createTestApp, type TestUser } from "./helpers/app";

/** perf-api: one session lookup per request, Server-Timing and gzip for JSON (no MongoDB). */

interface LookupCall {
	fresh: boolean;
	headers: Headers;
}

/** A Better Auth stand-in that counts lookups and answers session `s<n>`. */
function countingAuth(fail = false) {
	const calls: LookupCall[] = [];
	const auth = {
		api: {
			getSession: (input: {
				headers: Headers;
				query?: { disableCookieCache?: boolean };
			}) => {
				calls.push({
					fresh: input.query?.disableCookieCache === true,
					headers: input.headers,
				});
				if (fail) {
					return Promise.reject(new Error("session store down"));
				}
				return Promise.resolve({
					session: { id: `s${calls.length}` },
					user: { id: "u1" },
				});
			},
		},
	} as unknown as Auth;
	return { auth, calls };
}

describe("lookupSession: one Better Auth lookup per request", () => {
	test("plain asks of one request share one lookup", async () => {
		const { auth, calls } = countingAuth();
		const headers = new Headers({ cookie: "a=1" });
		const first = await lookupSession(auth, headers);
		const second = await lookupSession(auth, headers);
		expect(calls).toHaveLength(1);
		expect(second).toBe(first);
	});

	test("a fresh ask after a plain one reads again without the cookie cache", async () => {
		const { auth, calls } = countingAuth();
		const headers = new Headers();
		await lookupSession(auth, headers);
		const fresh = await lookupSession(auth, headers, { fresh: true });
		expect(calls.map((call) => call.fresh)).toEqual([false, true]);
		expect(fresh?.session?.id).toBe("s2");
		// Later plain asks get the fresh answer.
		expect((await lookupSession(auth, headers))?.session?.id).toBe("s2");
		expect(calls).toHaveLength(2);
	});

	test("a fresh answer serves later plain and fresh asks", async () => {
		const { auth, calls } = countingAuth();
		const headers = new Headers();
		await lookupSession(auth, headers, { fresh: true });
		await lookupSession(auth, headers);
		await lookupSession(auth, headers, { fresh: true });
		expect(calls).toHaveLength(1);
		expect(calls[0]?.fresh).toBe(true);
	});

	test("another request never gets this request's answer", async () => {
		const { auth, calls } = countingAuth();
		const mine = await lookupSession(auth, new Headers({ cookie: "same" }));
		const theirs = await lookupSession(auth, new Headers({ cookie: "same" }));
		expect(calls).toHaveLength(2);
		expect(mine?.session?.id).toBe("s1");
		expect(theirs?.session?.id).toBe("s2");
	});

	test("a failed lookup is not kept: the next ask of the request tries again", async () => {
		const { auth, calls } = countingAuth(true);
		const headers = new Headers();
		await expect(lookupSession(auth, headers)).rejects.toThrow(
			"session store down"
		);
		await expect(lookupSession(auth, headers)).rejects.toThrow(
			"session store down"
		);
		expect(calls).toHaveLength(2);
	});
});

const USER: TestUser = {
	email: "perf@example.test",
	emailVerified: true,
	id: "64b000000000000000000001",
	name: "Perf",
};
const PANEL = "https://app.test";
const TOTAL_METRIC = /(?:^|,\s*)total;dur=\d/;
const AUTH_METRIC = /(?:^|,\s*)auth;dur=\d/;
const VARY_ENCODING = /accept-encoding/i;

/** Count the fake Better Auth lookups of a test app. */
function countLookups(app: ReturnType<typeof createTestApp>): unknown[] {
	const api = app.deps.auth.api as unknown as {
		getSession: (input: unknown) => Promise<unknown>;
	};
	const original = api.getSession.bind(api);
	const calls: unknown[] = [];
	api.getSession = (input) => {
		calls.push(input);
		return original(input);
	};
	return calls;
}

describe("request middleware", () => {
	test("an API key request does not ask Better Auth for a session", async () => {
		const app = createTestApp();
		const calls = countLookups(app);
		const keyed = await app.request(null, "GET", "/", undefined, {
			[API_KEY_HEADER]: "agc_not-a-session",
		});
		expect(keyed.status).toBe(200);
		expect(calls).toHaveLength(0);
		await app.request(USER, "GET", "/");
		expect(calls).toHaveLength(1);
	});

	test("answers carry Server-Timing, readable only by allowed origins", async () => {
		const app = createTestApp();
		const panel = await app.request(USER, "GET", "/", undefined, {
			origin: PANEL,
		});
		const timing = panel.headers.get("server-timing") ?? "";
		expect(timing).toMatch(TOTAL_METRIC);
		expect(timing).toMatch(AUTH_METRIC);
		expect(panel.headers.get("timing-allow-origin")).toBe(PANEL);

		const stranger = await app.request(USER, "GET", "/", undefined, {
			origin: "https://evil.test",
		});
		expect(stranger.headers.get("server-timing")).toContain("total;dur=");
		expect(stranger.headers.get("timing-allow-origin")).toBeNull();
	});

	test("JSON answers are gzipped for clients that accept it, byte for byte the same", async () => {
		const app = createTestApp();
		const plain = await app.request(null, "GET", "/api/catalog");
		expect(plain.headers.get("content-encoding")).toBeNull();
		const plainText = await plain.text();

		const zipped = await app.request(null, "GET", "/api/catalog", undefined, {
			"accept-encoding": "gzip, deflate, br",
		});
		expect(zipped.headers.get("content-encoding")).toBe("gzip");
		expect(zipped.headers.get("vary") ?? "").toMatch(VARY_ENCODING);
		const bytes = new Uint8Array(await zipped.arrayBuffer());
		expect(bytes.byteLength).toBeLessThan(
			new TextEncoder().encode(plainText).byteLength
		);
		expect(new TextDecoder().decode(Bun.gunzipSync(bytes))).toBe(plainText);
	});

	test("text answers and the probes mounted before the API stay as they are", async () => {
		const app = createTestApp();
		const accept = { "accept-encoding": "gzip" };
		const text = await app.request(null, "GET", "/", undefined, accept);
		expect(text.headers.get("content-encoding")).toBeNull();
		expect(await text.text()).toBe("OK");

		const probe = await app.request(null, "GET", "/health/live", undefined, {
			...accept,
			origin: PANEL,
		});
		expect(probe.status).toBe(200);
		expect(probe.headers.get("content-encoding")).toBeNull();
		expect(probe.headers.get("server-timing")).toBeNull();
	});
});
