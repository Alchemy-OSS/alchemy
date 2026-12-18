import { describe, expect, test } from "bun:test";

import {
	type FetchLike,
	HetznerApiError,
	hetznerDelete,
	hetznerGet,
	hetznerPost,
} from "../src/hetzner-api";

/**
 * #64: every Hetzner request has a timeout, and only GETs are tried again
 * (429, 5xx, network errors, timeouts), never a POST or DELETE.
 */

type Answer = number | "hang" | "network";

/** Answers `answers` in turn (the last one repeats) and counts the tries. */
function scripted(answers: Answer[], onTry?: () => void) {
	const state = { tries: 0 };
	const fetch: FetchLike = (_input, init) => {
		const answer = answers[Math.min(state.tries, answers.length - 1)];
		state.tries += 1;
		onTry?.();
		if (answer === "hang") {
			return new Promise((_resolve, reject) => {
				const signal = init?.signal;
				signal?.addEventListener("abort", () => reject(signal.reason));
			});
		}
		if (answer === "network") {
			return Promise.reject(new TypeError("fetch failed"));
		}
		return Promise.resolve(
			answer === 200
				? Response.json({ ok: true })
				: new Response("busy", { status: answer })
		);
	};
	return { fetch, state };
}

const waits: number[] = [];
const options = (fetch: FetchLike, extra: { signal?: AbortSignal } = {}) => ({
	fetch,
	sleep: (ms: number) => {
		waits.push(ms);
		return Promise.resolve();
	},
	timeoutMs: 50,
	token: "t",
	...extra,
});

describe("Hetzner timeouts", () => {
	test("a hanging GET aborts after the timeout, tried 3 times", async () => {
		const { fetch, state } = scripted(["hang"]);
		const error = await hetznerGet("/servers", options(fetch)).catch(
			(caught: unknown) => caught
		);
		expect(error).toBeInstanceOf(HetznerApiError);
		expect((error as HetznerApiError).status).toBe(504);
		expect((error as HetznerApiError).message).toContain("timed out");
		expect(state.tries).toBe(3);
	});

	test("a hanging POST aborts after the timeout and is not sent again", async () => {
		const { fetch, state } = scripted(["hang"]);
		await expect(hetznerPost("/servers", options(fetch), {})).rejects.toThrow(
			"timed out after 50 ms"
		);
		expect(state.tries).toBe(1);
	});
});

describe("Hetzner retries", () => {
	test("a GET is retried on 503 and a network error, then succeeds", async () => {
		waits.length = 0;
		const { fetch, state } = scripted([503, "network", 200]);
		expect(await hetznerGet("/servers", options(fetch))).toEqual({ ok: true });
		expect(state.tries).toBe(3);
		// Backoff with jitter: [500, 1000) then [1000, 2000).
		expect(waits).toHaveLength(2);
		expect(waits[0]).toBeGreaterThanOrEqual(500);
		expect(waits[0]).toBeLessThan(1000);
		expect(waits[1]).toBeGreaterThanOrEqual(1000);
		expect(waits[1]).toBeLessThan(2000);
	});

	test("a GET honours Retry-After", async () => {
		waits.length = 0;
		let tries = 0;
		const fetch: FetchLike = () => {
			tries += 1;
			return Promise.resolve(
				tries === 1
					? new Response("slow down", {
							headers: { "retry-after": "2" },
							status: 429,
						})
					: Response.json({})
			);
		};
		await hetznerGet("/servers", options(fetch));
		expect(waits).toEqual([2000]);
	});

	test("a GET gives up after 3 tries with the last status", async () => {
		const { fetch, state } = scripted([503]);
		const error = await hetznerGet("/servers", options(fetch)).catch(
			(caught: unknown) => caught
		);
		expect((error as HetznerApiError).status).toBe(503);
		expect(state.tries).toBe(3);
	});

	test("a 4xx GET is not retried", async () => {
		const { fetch, state } = scripted([404]);
		await expect(hetznerGet("/servers/1", options(fetch))).rejects.toThrow(
			"404"
		);
		expect(state.tries).toBe(1);
	});

	test("POST and DELETE are never retried on 503", async () => {
		const post = scripted([503, 200]);
		await expect(
			hetznerPost("/servers", options(post.fetch), { name: "x" })
		).rejects.toThrow("503");
		expect(post.state.tries).toBe(1);
		const remove = scripted([503, 200]);
		await expect(
			hetznerDelete("/servers/1", options(remove.fetch))
		).rejects.toThrow("503");
		expect(remove.state.tries).toBe(1);
	});
});

describe("Hetzner caller abort", () => {
	test("the caller's abort stops a GET at once, without a retry", async () => {
		const controller = new AbortController();
		const { fetch, state } = scripted(["hang"], () =>
			queueMicrotask(() => controller.abort())
		);
		const error = await hetznerGet(
			"/servers",
			options(fetch, { signal: controller.signal })
		).catch((caught: unknown) => caught);
		expect((error as Error).name).toBe("AbortError");
		expect(state.tries).toBe(1);
	});

	test("an already aborted signal sends nothing", async () => {
		const { fetch, state } = scripted([200]);
		await expect(
			hetznerGet("/servers", options(fetch, { signal: AbortSignal.abort() }))
		).rejects.toThrow();
		expect(state.tries).toBe(0);
	});
});
