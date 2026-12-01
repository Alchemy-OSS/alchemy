/** A fake fetch and a client on top of it, shared by the request tests. */
import { Alchemy } from "../src/index";

export const KEY = "agc_test_0123456789abcdefghijklmnopqrstuvwxyzABCDEF";

export interface Call {
	body: string | null;
	headers: Headers;
	method: string;
	redirect: string | undefined;
	url: string;
}

export type Reply = Response | Error | (() => Response);

/** A fetch that records calls and answers from a queue. */
export function fakeFetch(replies: Reply[]) {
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

export function json(body: unknown, init: ResponseInit = {}): Response {
	return Response.json(body, init);
}

export function apiError(status: number, code: string, headers?: HeadersInit) {
	return json(
		{ error: { code, message: `it is ${code}` } },
		{ headers, status }
	);
}

export function client(replies: Reply[], options = {}) {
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
