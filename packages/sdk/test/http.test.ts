import { describe, expect, test } from "bun:test";
import packageJson from "../package.json" with { type: "json" };
import {
	Alchemy,
	AlchemyError,
	ApiError,
	ConnectionError,
	isApiError,
	VERSION,
} from "../src/index";

const KEY = "agc_test_0123456789abcdefghijklmnopqrstuvwxyzABCDEF";

interface Call {
	body: string | null;
	headers: Headers;
	method: string;
	redirect: string | undefined;
	url: string;
}

type Reply = Response | Error | (() => Response);

/** A fetch that records calls and answers from a queue. */
function fakeFetch(replies: Reply[]) {
	const calls: Call[] = [];
	const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({
			body: typeof init?.body === "string" ? init.body : null,
			headers: new Headers(init?.headers),
			method: init?.method ?? "GET",
			redirect: init?.redirect,
			url: String(input),
		});
		const reply = replies.shift();
		if (!reply) {
			return Promise.reject(new Error("no reply queued"));
		}
		if (reply instanceof Error) {
			return Promise.reject(reply);
		}
		return Promise.resolve(typeof reply === "function" ? reply() : reply);
	}) as typeof globalThis.fetch;
	return { calls, fetch };
}

function json(body: unknown, init: ResponseInit = {}): Response {
	return Response.json(body, init);
}

function apiError(status: number, code: string, headers?: HeadersInit) {
	return json(
		{ error: { code, message: `it is ${code}` } },
		{ headers, status }
	);
}

function client(replies: Reply[], options = {}) {
	const fake = fakeFetch(replies);
	return {
		...fake,
		client: new Alchemy({
			apiKey: KEY,
			baseUrl: "https://api.test",
			fetch: fake.fetch,
			...options,
		}),
	};
}

describe("requests", () => {
	test("sends the key, a user agent and JSON to the filled-in path", async () => {
		const { calls, client: sdk } = client([json({ ok: true })]);
		await sdk.servers.command("srv 1/x", "say hi");
		expect(calls).toHaveLength(1);
		const [call] = calls;
		expect(call?.method).toBe("POST");
		expect(call?.url).toBe("https://api.test/api/servers/srv%201%2Fx/command");
		expect(call?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
		expect(call?.headers.get("user-agent")).toBe(`alchemy-sdk/${VERSION}`);
		expect(call?.headers.get("content-type")).toBe("application/json");
		expect(call?.body).toBe('{"command":"say hi"}');
		// A redirect must never carry the key to another host.
		expect(call?.redirect).toBe("manual");
	});

	test("adds query parameters and skips undefined ones", async () => {
		const { calls, client: sdk } = client([json({ lines: ["a", "b"] })]);
		const lines = await sdk.servers.console("s1", { lines: 2 });
		expect(lines).toEqual(["a", "b"]);
		expect(calls[0]?.url).toBe(
			"https://api.test/api/servers/s1/console?lines=2"
		);
	});

	test("the typed request reaches any route", async () => {
		const { calls, client: sdk } = client([json({ versions: [] })]);
		await sdk.request(
			"get",
			"/api/servers/{id}/mods/projects/{projectId}/versions",
			{
				params: { id: "s1", projectId: "p9" },
				query: { source: "modrinth" },
			}
		);
		expect(calls[0]?.url).toBe(
			"https://api.test/api/servers/s1/mods/projects/p9/versions?source=modrinth"
		);
	});

	test("public routes work without a key and send no Authorization", async () => {
		const saved = process.env.ALCHEMY_API_KEY;
		delete process.env.ALCHEMY_API_KEY;
		try {
			const fake = fakeFetch([json({ plans: [] })]);
			const sdk = new Alchemy({
				baseUrl: "https://api.test",
				fetch: fake.fetch,
			});
			expect(sdk.authenticated).toBe(false);
			await sdk.platform.catalog();
			expect(fake.calls[0]?.headers.has("authorization")).toBe(false);
		} finally {
			if (saved !== undefined) {
				process.env.ALCHEMY_API_KEY = saved;
			}
		}
	});

	test("a redirect is an error, never followed", async () => {
		const { calls, client: sdk } = client([
			Response.redirect("https://evil.test/api/servers", 302),
		]);
		await expect(sdk.servers.list()).rejects.toThrow("was redirected");
		expect(calls).toHaveLength(1);
	});

	test("a missing path parameter is refused before any request", async () => {
		const { calls, client: sdk } = client([]);
		await expect(sdk.servers.get("")).rejects.toThrow(AlchemyError);
		expect(calls).toHaveLength(0);
	});
});

describe("base URL", () => {
	test("there is no built-in address: it must be given", () => {
		const saved = process.env.ALCHEMY_API_URL;
		const message =
			"Set ALCHEMY_API_URL or pass baseUrl: the address of your Alchemy API";
		try {
			for (const value of [undefined, "", "   "]) {
				if (value === undefined) {
					delete process.env.ALCHEMY_API_URL;
				} else {
					process.env.ALCHEMY_API_URL = value;
				}
				expect(() => new Alchemy({ apiKey: KEY })).toThrow(AlchemyError);
				expect(() => new Alchemy({ apiKey: KEY })).toThrow(message);
				expect(() => new Alchemy({ apiKey: KEY, baseUrl: " " })).toThrow(
					message
				);
			}
			// The message never repeats the key.
			let text = "";
			try {
				text = new Alchemy({ apiKey: KEY }).baseUrl;
			} catch (error) {
				text = error instanceof Error ? error.message : "";
			}
			expect(text).toBe(message);
			expect(text).not.toContain("agc_");
		} finally {
			if (saved === undefined) {
				delete process.env.ALCHEMY_API_URL;
			} else {
				process.env.ALCHEMY_API_URL = saved;
			}
		}
	});

	test("reads the address from ALCHEMY_API_URL, and baseUrl wins over it", () => {
		const saved = process.env.ALCHEMY_API_URL;
		try {
			process.env.ALCHEMY_API_URL = "https://env.test/";
			expect(new Alchemy({ apiKey: KEY }).baseUrl).toBe("https://env.test");
			expect(
				new Alchemy({ apiKey: KEY, baseUrl: "https://option.test" }).baseUrl
			).toBe("https://option.test");
		} finally {
			if (saved === undefined) {
				delete process.env.ALCHEMY_API_URL;
			} else {
				process.env.ALCHEMY_API_URL = saved;
			}
		}
	});

	test("refuses plain http, except for localhost", () => {
		expect(() => new Alchemy({ baseUrl: "http://api.test" })).toThrow(
			"must use https"
		);
		expect(new Alchemy({ baseUrl: "http://localhost:3000/" }).baseUrl).toBe(
			"http://localhost:3000"
		);
		expect(
			new Alchemy({
				allowInsecureHttp: true,
				baseUrl: "http://10.0.0.2:3000",
			}).baseUrl
		).toBe("http://10.0.0.2:3000");
	});

	test("refuses paths that would leave the API host", async () => {
		const { calls, client: sdk } = client([]);
		await expect(sdk.json("get", "//evil.test/x")).rejects.toThrow(
			AlchemyError
		);
		await expect(sdk.json("get", "https://evil.test/x")).rejects.toThrow(
			AlchemyError
		);
		expect(calls).toHaveLength(0);
	});
});

describe("errors", () => {
	test("an API error carries status, code, details and no key", async () => {
		const { client: sdk } = client([
			json(
				{
					error: {
						code: "checkout_required",
						details: { checkoutUrl: "https://pay.test/c" },
						message: "Complete the checkout",
					},
				},
				{ status: 402 }
			),
		]);
		const error = await sdk.servers.changePlan("s1", "ember").catch((e) => e);
		expect(error).toBeInstanceOf(ApiError);
		expect(isApiError(error, "checkout_required")).toBe(true);
		expect(isApiError(error, "not_found")).toBe(false);
		expect(error.status).toBe(402);
		expect(error.details).toEqual({ checkoutUrl: "https://pay.test/c" });
		expect(error.path).toBe("/api/servers/{id}/plan");
		expect(JSON.stringify(error) + error.message + error.stack).not.toContain(
			KEY
		);
	});

	test("a non-JSON error page still becomes an ApiError", async () => {
		const { client: sdk } = client([
			new Response("<html>bad gateway</html>", { status: 502 }),
		]);
		const error = await sdk.servers.stop("s1").catch((e) => e);
		expect(error).toBeInstanceOf(ApiError);
		expect(error.code).toBe("http_error");
	});

	test("the client never prints its key", () => {
		const { client: sdk } = client([]);
		expect(JSON.stringify(sdk)).not.toContain(KEY);
		expect(Bun.inspect(sdk)).not.toContain(KEY);
	});
});

describe("retries", () => {
	test("waits out a rate limit, for any method", async () => {
		const { calls, client: sdk } = client([
			apiError(429, "rate_limited", { "retry-after": "0" }),
			json({ ok: true }),
		]);
		await sdk.servers.restart("s1");
		expect(calls).toHaveLength(2);
	});

	test("returns a long rate limit to the caller instead of sleeping", async () => {
		const { calls, client: sdk } = client([
			apiError(429, "rate_limited", { "retry-after": "3600" }),
		]);
		const error = await sdk.servers.restart("s1").catch((e) => e);
		expect(error.retryAfterSeconds).toBe(3600);
		expect(calls).toHaveLength(1);
	});

	test("repeats a failed read, never a failed write", async () => {
		const read = client([apiError(503, "unavailable"), json({ servers: [] })]);
		expect(await read.client.servers.list()).toEqual([]);
		expect(read.calls).toHaveLength(2);

		const write = client([apiError(503, "unavailable"), json({ ok: true })]);
		await expect(write.client.servers.stop("s1")).rejects.toThrow(ApiError);
		expect(write.calls).toHaveLength(1);
	});

	test("does not repeat a read of a sleeping server", async () => {
		const { calls, client: sdk } = client([apiError(503, "agent_offline")]);
		const error = await sdk.servers.stats("s1").catch((e) => e);
		expect(error.agentOffline).toBe(true);
		expect(calls).toHaveLength(1);
	});

	test("a dropped connection becomes a ConnectionError after the retries", async () => {
		const { calls, client: sdk } = client(
			[new TypeError("socket hang up"), new TypeError("socket hang up")],
			{ maxRetries: 1 }
		);
		await expect(sdk.servers.list()).rejects.toThrow(ConnectionError);
		expect(calls).toHaveLength(2);
	});
});

describe("waitFor", () => {
	const server = (status: string) =>
		json({
			id: "s1",
			status,
			statusMessage: status === "error" ? "boom" : null,
		});

	test("polls until the status is reached", async () => {
		const { calls, client: sdk } = client([
			server("waking"),
			server("waking"),
			server("active"),
		]);
		const result = await sdk.servers.waitFor("s1", "active", { intervalMs: 1 });
		expect(result.status).toBe("active");
		expect(calls).toHaveLength(3);
	});

	test("stops at once when the server ends in error", async () => {
		const { client: sdk } = client([server("error")]);
		await expect(
			sdk.servers.waitFor("s1", "active", { intervalMs: 1 })
		).rejects.toThrow("boom");
	});

	test("gives up after the time limit", async () => {
		const { client: sdk } = client([server("waking"), server("waking")]);
		await expect(
			sdk.servers.waitFor("s1", "active", { intervalMs: 1, timeoutMs: 0 })
		).rejects.toThrow("still waking");
	});
});

test("VERSION matches package.json", () => {
	expect(VERSION).toBe(packageJson.version);
});
