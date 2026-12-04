import { afterEach, describe, expect, test } from "bun:test";
import { CLIENT_CAPABILITIES_HEADER } from "@alchemy/shared/api";

import { api } from "./api";
import { ApiRequestError, SERVER_URL } from "./api-request";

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

	test("a non-JSON error (a proxy's HTML page) still becomes an error", async () => {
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
		expect(error.message).toBe("502 Bad Gateway");
		expect(error.details).toBeUndefined();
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
});
