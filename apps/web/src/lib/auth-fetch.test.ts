import { afterEach, describe, expect, test } from "bun:test";
import {
	NETWORK_ERROR_CODE,
	NETWORK_ERROR_TEXT,
} from "@alchemy/shared/client-errors";

import { authFetch, keepPageOnSignIn } from "./auth-fetch";

const realFetch = globalThis.fetch;
const URL_OF_SIGN_IN = "https://api.test/api/auth/sign-in/email";

function answerWith(answer: () => Promise<Response>): void {
	globalThis.fetch = answer as unknown as typeof fetch;
}

afterEach(() => {
	globalThis.fetch = realFetch;
});

describe("authFetch", () => {
	test("no answer becomes an error with the panel's sentence (#299)", async () => {
		answerWith(() => Promise.reject(new TypeError("Failed to fetch")));
		const response = await authFetch(URL_OF_SIGN_IN);
		expect(response.ok).toBe(false);
		// Not a 401: a session check without an answer signs nobody out.
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({
			code: NETWORK_ERROR_CODE,
			message: NETWORK_ERROR_TEXT,
		});
	});

	test("a canceled request stays a cancel", async () => {
		const cancel = new DOMException("Stopped", "AbortError");
		answerWith(() => Promise.reject(cancel));
		const thrown = await authFetch(URL_OF_SIGN_IN).catch(
			(error: unknown) => error
		);
		expect(thrown).toBe(cancel);
	});

	test("an answer passes through as it is", async () => {
		const answer = new Response("{}", { status: 401 });
		answerWith(() => Promise.resolve(answer));
		expect(await authFetch(URL_OF_SIGN_IN)).toBe(answer);
	});
});

describe("keepPageOnSignIn", () => {
	test("a password sign-in does not load the page anew (#300)", () => {
		const data = { redirect: true, url: "https://alchemy.test/dashboard" };
		keepPageOnSignIn({ data, request: { url: new URL(URL_OF_SIGN_IN) } });
		expect(data.redirect).toBe(false);
	});

	test("other answers still lead where they say, such as the billing portal", () => {
		const data = { redirect: true, url: "https://portal.test" };
		keepPageOnSignIn({
			data,
			request: { url: "https://api.test/api/auth/customer/portal" },
		});
		expect(data.redirect).toBe(true);
		expect(() =>
			keepPageOnSignIn({ data: null, request: { url: URL_OF_SIGN_IN } })
		).not.toThrow();
	});
});
