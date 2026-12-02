import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { z } from "zod";

import { ApiHttpError } from "../src/lib/errors";
import { JsonClient } from "../src/lib/json-client";

/*
 * The cached upstream client behind the mod, plugin and modpack search
 * proxies (Modrinth, FTB, CurseForge, Hangar, Spiget, GitHub). Whatever the
 * upstream does, a caller gets either parsed data or one of two clean API
 * errors: 404 for "not there", 502 `<name>_unavailable` for everything else.
 */

const Project = z.object({ id: z.string(), title: z.string() });
const NOW = new Date("2026-12-01T00:00:00.000Z");
const TTL_MS = 60_000;

interface Call {
	headers: Headers;
	redirect: RequestInit["redirect"];
	url: string;
}

/** A client whose upstream answers with `respond`, recording each call. */
const clientFor = (respond: (call: Call) => Response | Promise<Response>) => {
	const calls: Call[] = [];
	const client = new JsonClient({
		baseUrl: "https://upstream.test/v2",
		cacheEntries: 2,
		fetch: ((input: string | URL | Request, init?: RequestInit) => {
			const call = {
				headers: new Headers(init?.headers),
				redirect: init?.redirect,
				url: String(input),
			};
			calls.push(call);
			return Promise.resolve(respond(call));
		}) as unknown as typeof fetch,
		headers: { "x-api-key": "k" },
		name: "modrinth",
	});
	return { calls, client };
};

/** The ApiHttpError a promise rejects with. */
const rejection = async (promise: Promise<unknown>): Promise<ApiHttpError> => {
	const error = await promise.then(
		() => null,
		(reason: unknown) => reason
	);
	if (!(error instanceof ApiHttpError)) {
		throw new Error(`expected an ApiHttpError, got ${String(error)}`);
	}
	return error;
};

afterEach(() => {
	setSystemTime();
});

describe("JsonClient.get: failures become clean API errors", () => {
	test("an unreachable upstream is a 502 named after it", async () => {
		const { client } = clientFor(() => {
			throw new TypeError("fetch failed");
		});
		const error = await rejection(client.get("/project/x", Project, TTL_MS));
		expect(error.status).toBe(502);
		expect(error.code).toBe("modrinth_unavailable");
		expect(error.message).toBe(
			"modrinth could not be reached, try again later"
		);
	});

	test("an upstream 404 is our 404, naming the upstream", async () => {
		const { client } = clientFor(() => new Response("nope", { status: 404 }));
		const error = await rejection(client.get("/project/x", Project, TTL_MS));
		expect(error.status).toBe(404);
		expect(error.code).toBe("not_found");
		expect(error.message).toBe("Not found on modrinth");
	});

	test("5xx, 429 and other error answers are a 502", async () => {
		for (const status of [500, 503, 429, 401]) {
			const { client } = clientFor(() => new Response("x", { status }));
			const error = await rejection(client.get("/p", Project, TTL_MS));
			expect([status, error.status, error.code]).toEqual([
				status,
				502,
				"modrinth_unavailable",
			]);
		}
	});

	test("a body that is not JSON, or not the expected shape, is a 502", async () => {
		const bodies = ["<html>maintenance</html>", '{"id":1}', "null"];
		for (const body of bodies) {
			const { client } = clientFor(() => new Response(body));
			const error = await rejection(client.get("/p", Project, TTL_MS));
			expect([body, error.status]).toEqual([body, 502]);
		}
	});

	test("failures are not cached: the next call asks again", async () => {
		let up = false;
		const { calls, client } = clientFor(() =>
			up
				? Response.json({ id: "a", title: "A" })
				: new Response("down", { status: 503 })
		);
		await rejection(client.get("/p", Project, TTL_MS));
		up = true;
		expect(await client.get("/p", Project, TTL_MS)).toEqual({
			id: "a",
			title: "A",
		});
		expect(calls).toHaveLength(2);
	});
});

describe("JsonClient.get: requests and the cache", () => {
	test("sends JSON accept and the configured headers to baseUrl + path", async () => {
		const { calls, client } = clientFor(() =>
			Response.json({ id: "a", title: "A" })
		);
		await client.get("/project/a?x=1", Project, TTL_MS);
		expect(calls[0]?.url).toBe("https://upstream.test/v2/project/a?x=1");
		expect(calls[0]?.headers.get("accept")).toBe("application/json");
		expect(calls[0]?.headers.get("x-api-key")).toBe("k");
	});

	test("answers from the cache until the TTL ends, then asks again", async () => {
		setSystemTime(NOW);
		let title = "First";
		const { calls, client } = clientFor(() =>
			Response.json({ id: "a", title })
		);
		expect((await client.get("/a", Project, TTL_MS)).title).toBe("First");
		title = "Second";
		setSystemTime(new Date(NOW.getTime() + TTL_MS - 1));
		expect((await client.get("/a", Project, TTL_MS)).title).toBe("First");
		expect(calls).toHaveLength(1);
		setSystemTime(new Date(NOW.getTime() + TTL_MS));
		expect((await client.get("/a", Project, TTL_MS)).title).toBe("Second");
		expect(calls).toHaveLength(2);
	});

	test("keeps only the newest entries (cacheEntries)", async () => {
		const { calls, client } = clientFor((call) =>
			Response.json({ id: call.url, title: "t" })
		);
		for (const path of ["/a", "/b", "/c"]) {
			await client.get(path, Project, TTL_MS);
		}
		await client.get("/a", Project, TTL_MS);
		expect(calls.map((call) => call.url.slice(-2))).toEqual([
			"/a",
			"/b",
			"/c",
			"/a",
		]);
	});
});

describe("JsonClient.redirectTarget", () => {
	test("returns the Location of a redirect without following it", async () => {
		const { calls, client } = clientFor(() =>
			Response.redirect("https://cdn.test/file.jar", 302)
		);
		expect(await client.redirectTarget("/download/1")).toBe(
			"https://cdn.test/file.jar"
		);
		expect(calls[0]?.redirect).toBe("manual");
	});

	test("a non-redirect answer is null; an unreachable upstream is a 502", async () => {
		const ok = clientFor(() => new Response("body"));
		expect(await ok.client.redirectTarget("/download/1")).toBeNull();
		const down = clientFor(() => {
			throw new TypeError("fetch failed");
		});
		const error = await rejection(down.client.redirectTarget("/download/1"));
		expect([error.status, error.code]).toEqual([502, "modrinth_unavailable"]);
	});
});
