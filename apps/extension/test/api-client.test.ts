/// <reference types="bun" />
import { afterEach, describe, expect, mock, test } from "bun:test";
import {
	NETWORK_ERROR_TEXT,
	STARTS_PAUSED_TEXT,
	UNREADABLE_ERROR_TEXT,
} from "@alchemy/shared/client-errors";
import {
	STARTS_PAUSED_CODE,
	STARTS_PAUSED_MESSAGE,
} from "@alchemy/shared/starts-paused";

import {
	ApiRequestError,
	apiFetch,
	listServers,
	powerServer,
} from "../lib/api";
import { CAPABILITIES_HEADER, CAPABILITIES_VALUE } from "../lib/format";
import { getSettings, normalizeBaseUrl, saveSettings } from "../lib/settings";

/*
 * The popup's API client: whatever the network or the API does, the popup
 * gets data or an ApiRequestError with a message it can show. The browser's
 * extension storage is replaced by an in-memory one, so the saved API URL
 * is under the test's control (mock.module updates the imported binding).
 */

const stored: Record<string, unknown> = {};
mock.module("wxt/browser", () => ({
	browser: {
		storage: {
			local: {
				get: (key: string) => Promise.resolve({ [key]: stored[key] }),
				set: (values: Record<string, unknown>) => {
					Object.assign(stored, values);
					return Promise.resolve();
				},
			},
			onChanged: {
				addListener: () => undefined,
				removeListener: () => undefined,
			},
		},
	},
}));

const API_URL = "https://api.example.com";
const realFetch = globalThis.fetch;

interface Sent {
	init: RequestInit | undefined;
	url: string;
}

const answer = (respond: () => Response | Promise<Response>): Sent[] => {
	const sent: Sent[] = [];
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		sent.push({ init, url: String(input) });
		return Promise.resolve().then(respond);
	}) as typeof fetch;
	return sent;
};

/** The ApiRequestError a call rejects with. */
const failure = async (call: Promise<unknown>) => {
	const error = await call.then(
		() => null,
		(reason: unknown) => reason
	);
	if (!(error instanceof ApiRequestError)) {
		throw new Error(`expected an ApiRequestError, got ${String(error)}`);
	}
	return error;
};

afterEach(async () => {
	globalThis.fetch = realFetch;
	await saveSettings({ apiUrl: API_URL, webUrl: "https://app.example.com" });
});

describe("normalizeBaseUrl (the settings form)", () => {
	test("refuses empty, malformed and non-http(s) URLs", () => {
		for (const input of [
			"",
			"   ",
			"api.example.com",
			"not a url",
			"ftp://api.example.com",
			"javascript:alert(1)",
			"file:///etc/passwd",
		]) {
			expect([input, normalizeBaseUrl(input)]).toEqual([input, null]);
		}
	});

	test("keeps origin and path, drops query, hash and trailing slashes", () => {
		expect(normalizeBaseUrl("  https://api.example.com//  ")).toBe(
			"https://api.example.com"
		);
		expect(normalizeBaseUrl("http://10.0.0.5:3000/alchemy/?x=1#top")).toBe(
			"http://10.0.0.5:3000/alchemy"
		);
	});

	test("an invalid stored URL falls back to the default instead of breaking", async () => {
		await saveSettings({ apiUrl: "javascript:alert(1)", webUrl: "nope" });
		const settings = await getSettings();
		expect(settings.apiUrl).toStartWith("http");
		expect(settings.webUrl).toStartWith("http");
	});
});

describe("apiFetch failures", () => {
	test("an unreachable API is status 0 with the URL it tried", async () => {
		await saveSettings({ apiUrl: API_URL, webUrl: API_URL });
		answer(() => Promise.reject(new TypeError("Failed to fetch")));
		const error = await failure(apiFetch("/api/servers"));
		expect(error.status).toBe(0);
		expect(error.message).toBe(NETWORK_ERROR_TEXT);
		expect(error.cause).toBeInstanceOf(TypeError);
	});

	test("an API error shows the server's message", async () => {
		answer(() =>
			Response.json(
				{ error: { code: "forbidden", message: "You cannot do that" } },
				{ status: 403 }
			)
		);
		const error = await failure(powerServer("s1", "stop"));
		expect([error.status, error.message]).toEqual([403, "You cannot do that"]);
	});

	test("a paused start shows the pause sentence, read from the code", async () => {
		answer(() =>
			Response.json(
				{
					error: {
						code: STARTS_PAUSED_CODE,
						message: STARTS_PAUSED_MESSAGE,
					},
				},
				{ status: 503 }
			)
		);
		const error = await failure(powerServer("s1", "start"));
		expect([error.status, error.message]).toEqual([503, STARTS_PAUSED_TEXT]);
	});

	test("an error without an ApiError body shows one plain sentence, never the page", async () => {
		const bodies = ["", "<html>502</html>", '{"error":"x"}'];
		const sent = answer(
			() => new Response(bodies[sent.length - 1], { status: 502 })
		);
		const messages: string[] = [];
		for (const body of bodies) {
			messages.push(
				// biome-ignore lint/performance/noAwaitInLoops: one stubbed answer per call, in order.
				(await failure(apiFetch(`/api/servers?body=${body.length}`))).message
			);
		}
		expect(messages).toEqual(bodies.map(() => UNREADABLE_ERROR_TEXT));
	});

	test("an empty success body is null, not a crash", async () => {
		answer(() => new Response("", { status: 200 }));
		expect(await apiFetch("/api/auth/get-session")).toBeNull();
	});
});

describe("apiFetch requests", () => {
	test("sends the session cookie and the capability header to the saved API", async () => {
		await saveSettings({ apiUrl: API_URL, webUrl: API_URL });
		const sent = answer(() => Response.json({ ok: true }));
		await powerServer("a/b", "restart");
		const [call] = sent;
		expect(call?.url).toBe(`${API_URL}/api/servers/a%2Fb/power`);
		expect(call?.init?.method).toBe("POST");
		expect(call?.init?.credentials).toBe("include");
		expect(call?.init?.body).toBe('{"action":"restart"}');
		const headers = call?.init?.headers as Record<string, string>;
		expect(headers["Content-Type"]).toBe("application/json");
		expect(headers[CAPABILITIES_HEADER]).toBe(CAPABILITIES_VALUE);
	});

	test("listServers hides deleted servers and puts the newest first", async () => {
		answer(() =>
			Response.json({
				servers: [
					{
						createdAt: "2026-01-01T00:00:00.000Z",
						id: "old",
						status: "active",
					},
					{
						createdAt: "2026-03-01T00:00:00.000Z",
						id: "gone",
						status: "deleted",
					},
					{
						createdAt: "2026-02-01T00:00:00.000Z",
						id: "new",
						status: "active",
					},
				],
			})
		);
		expect((await listServers()).map((server) => server.id)).toEqual([
			"new",
			"old",
		]);
	});
});
