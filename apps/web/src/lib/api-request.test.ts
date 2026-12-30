import { afterEach, describe, expect, test } from "bun:test";
import { CLIENT_CAPABILITIES_HEADER } from "@alchemy/shared/api";
import {
	NETWORK_ERROR_TEXT,
	STARTS_PAUSED_TEXT,
	UNREADABLE_ERROR_TEXT,
} from "@alchemy/shared/client-errors";
import {
	STARTS_PAUSED_CODE,
	STARTS_PAUSED_MESSAGE,
} from "@alchemy/shared/starts-paused";

import { api, IDEMPOTENCY_KEY_HEADER, newIdempotencyKey } from "./api";
import {
	ApiRequestError,
	CLIENT_CAPABILITIES,
	SERVER_URL,
} from "./api-request";
import { fetchActivity } from "./panel/queries";

/*
 * What every panel call does with the API's answer: a JSON error becomes an
 * ApiRequestError the UI can show (code, message, details), a proxy's HTML
 * error still becomes one, and 204 is "done, nothing to read".
 */

interface Sent {
	body: string | undefined;
	credentials: RequestCredentials | undefined;
	headers: Record<string, string>;
	method: string | undefined;
	url: string;
}

const realFetch = globalThis.fetch;

/** Answers every request with `response` and records what was sent. */
const answer = (response: () => Response): Sent[] => {
	const sent: Sent[] = [];
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		sent.push({
			body: init?.body as string | undefined,
			credentials: init?.credentials,
			headers: init?.headers as Record<string, string>,
			method: init?.method,
			url: String(input),
		});
		return Promise.resolve(response());
	}) as typeof fetch;
	return sent;
};

/** The ApiRequestError a call rejects with. */
const failure = async (call: Promise<unknown>): Promise<ApiRequestError> => {
	const error = await call.then(
		() => null,
		(reason: unknown) => reason
	);
	if (!(error instanceof ApiRequestError)) {
		throw new Error(`expected an ApiRequestError, got ${String(error)}`);
	}
	return error;
};

afterEach(() => {
	globalThis.fetch = realFetch;
});

describe("API errors reach the UI", () => {
	test("a JSON error keeps the server's status, code, message and details", async () => {
		answer(() =>
			Response.json(
				{
					error: {
						code: "plan_limit",
						details: { limit: 3 },
						message: "Your plan allows 3 servers",
					},
				},
				{ status: 402 }
			)
		);
		const error = await failure(api.listServers());
		expect(error.status).toBe(402);
		expect(error.code).toBe("plan_limit");
		expect(error.message).toBe("Your plan allows 3 servers");
		expect(error.details).toEqual({ limit: 3 });
	});

	test("a non-JSON error (a proxy's HTML page) shows a plain sentence, not the page", async () => {
		answer(
			() =>
				new Response("<html>Bad Gateway</html>", {
					status: 502,
					statusText: "Bad Gateway",
				})
		);
		const error = await failure(api.getServer("s1"));
		expect(error.status).toBe(502);
		expect(error.code).toBe("http_error");
		expect(error.message).toBe(UNREADABLE_ERROR_TEXT);
		expect(error.details).toBeUndefined();
	});

	test("an edge block page on a start (403 text/html) shows a plain sentence", async () => {
		answer(
			() =>
				new Response(
					"<!DOCTYPE html><title>Attention Required! | Cloudflare</title>",
					{ headers: { "Content-Type": "text/html" }, status: 403 }
				)
		);
		const error = await failure(api.power("s1", "start"));
		expect([error.status, error.code]).toEqual([403, "http_error"]);
		expect(error.message).toBe(UNREADABLE_ERROR_TEXT);
	});

	test("starts_paused shows the pause sentence, read from the code", async () => {
		answer(() =>
			Response.json(
				{
					error: { code: STARTS_PAUSED_CODE, message: STARTS_PAUSED_MESSAGE },
				},
				{ status: 503 }
			)
		);
		const error = await failure(api.power("s1", "start"));
		expect([error.status, error.code]).toEqual([503, STARTS_PAUSED_CODE]);
		expect(error.message).toBe(STARTS_PAUSED_TEXT);
	});

	test("downloads, the assistant and the activity list name the capabilities", async () => {
		const caps = `caps=${encodeURIComponent(CLIENT_CAPABILITIES)}`;
		for (const url of [
			api.aiUrl("s1"),
			api.backups.downloadUrl("s1", "b1"),
			api.files.downloadUrl("s1", "a b.txt"),
		]) {
			expect(url).toStartWith(`${SERVER_URL}/api/servers/s1/`);
			expect(url).toEndWith(caps);
		}
		expect(api.files.downloadUrl("s1", "a b.txt")).toContain(
			"/files/download?path=a%20b.txt&caps="
		);
		const sent = answer(() => Response.json({ activity: [] }));
		expect(await fetchActivity("s1")).toEqual([]);
		expect(sent[0]?.url).toBe(
			`${SERVER_URL}/api/servers/s1/activity?limit=200&${caps}`
		);
	});

	test("a request that gets no answer shows the network sentence", async () => {
		globalThis.fetch = (() =>
			Promise.reject(
				new TypeError("Failed to fetch")
			)) as unknown as typeof fetch;
		const error = await failure(api.wake("s1"));
		expect([error.status, error.code]).toEqual([0, "network_error"]);
		expect(error.message).toBe(NETWORK_ERROR_TEXT);
	});

	test("a canceled request stays a cancel", async () => {
		globalThis.fetch = (() =>
			Promise.reject(
				new DOMException("The operation was aborted.", "AbortError")
			)) as unknown as typeof fetch;
		const error = await api.getServer("s1").then(
			() => null,
			(reason: unknown) => reason
		);
		expect(error).toBeInstanceOf(DOMException);
		expect((error as DOMException).name).toBe("AbortError");
	});

	test("a 404 for a server that is gone is an error, not empty data", async () => {
		answer(() =>
			Response.json(
				{ error: { code: "not_found", message: "Server not found" } },
				{ status: 404 }
			)
		);
		const error = await failure(api.deleteServer("gone"));
		expect([error.status, error.code]).toEqual([404, "not_found"]);
	});
});

describe("what a call sends", () => {
	test("a write sends JSON with the capability header and the session cookie", async () => {
		const sent = answer(() => Response.json({ ok: true }));
		await api.domains.add("s1", "play.example.com");
		expect(sent).toHaveLength(1);
		const [write] = sent;
		expect(write?.method).toBe("POST");
		expect(write?.url).toBe(`${SERVER_URL}/api/servers/s1/domains`);
		expect(write?.body).toBe('{"host":"play.example.com"}');
		expect(write?.credentials).toBe("include");
		expect(write?.headers["Content-Type"]).toBe("application/json");
		expect(write?.headers[CLIENT_CAPABILITIES_HEADER]).toBeString();
	});

	test("a read sends no body and no custom header (no CORS preflight)", async () => {
		const sent = answer(() => Response.json({ servers: [] }));
		expect(await api.listServers()).toEqual({ servers: [] });
		const [read] = sent;
		expect(read?.method).toBe("GET");
		expect(read?.body).toBeUndefined();
		expect(read?.headers).toEqual({});
		expect(read?.url).toStartWith(`${SERVER_URL}/api/servers?caps=`);
	});

	test("path parts from the user are encoded", async () => {
		const sent = answer(() => Response.json({ ok: true }));
		await api.domains.remove("s1", "a b/c?d");
		expect(sent[0]?.url).toBe(
			`${SERVER_URL}/api/servers/s1/domains/a%20b%2Fc%3Fd`
		);
		expect(sent[0]?.method).toBe("DELETE");
	});

	test("204 No Content resolves without reading a body", async () => {
		answer(() => new Response(null, { status: 204 }));
		expect(await api.domains.remove("s1", "play.example.com")).toBeUndefined();
	});

	test("creating a server sends its Idempotency-Key, and only when given", async () => {
		const sent = answer(() => Response.json({ server: { id: "s1" } }));
		const key = newIdempotencyKey();
		const input = { gameId: "minecraft-java" } as Parameters<
			typeof api.createServer
		>[0];
		await api.createServer(input, key);
		await api.createServer(input);
		expect(sent[0]?.method).toBe("POST");
		expect(sent[0]?.headers[IDEMPOTENCY_KEY_HEADER]).toBe(key);
		expect(sent[1]?.headers[IDEMPOTENCY_KEY_HEADER]).toBeUndefined();
		expect(key).not.toBe(newIdempotencyKey());
	});
});

describe("long work (#150)", () => {
	const TASK_ID = "a".repeat(24);

	/** A 202 for the change, then the task with `answer`. */
	const longWork = (status: number, body: unknown): Sent[] => {
		let calls = 0;
		return answer(() => {
			calls += 1;
			return calls === 1
				? Response.json(
						{ longTask: { id: TASK_ID, serverId: "s1" } },
						{ status: 202 }
					)
				: Response.json({
						tasks: [
							{
								answer: { body: JSON.stringify(body), status },
								error: null,
								finishedAt: null,
								id: TASK_ID,
								startedAt: "2026-12-30T00:00:00.000Z",
								status: status < 400 ? "done" : "failed",
								title: "Extracting world.zip",
							},
						],
					});
		});
	};

	test("a 202 is followed until the work ends", async () => {
		const sent = longWork(200, { ok: true });
		expect(await api.files.extract("s1", "world.zip", "")).toEqual({
			ok: true,
		});
		expect(sent).toHaveLength(2);
		expect(sent[1]?.url).toContain(`/api/servers/s1/tasks?task=${TASK_ID}`);
	}, 10_000);

	test("work that fails later fails like the request would have", async () => {
		longWork(413, {
			error: { code: "too_large", message: "The archive is too large" },
		});
		const error = await failure(api.files.extract("s1", "world.zip", ""));
		expect(error.status).toBe(413);
		expect(error.code).toBe("too_large");
	}, 10_000);
});
