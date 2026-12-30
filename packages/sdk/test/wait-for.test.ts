import { describe, expect, test } from "bun:test";
import { apiError, client, json } from "./fake-fetch";

/** #279: `servers.waitFor` and what can happen between two checks. */

const server = (status: string, powerState: string | null = null) =>
	json({ id: "s1", powerState, status, statusMessage: null });
/** Fails a check for good: no retry inside the request. */
const NO_RETRY = { maxRetries: 0 };

describe("waitFor between two checks", () => {
	test("goes on after checks that failed", async () => {
		const { calls, client: sdk } = client(
			[
				server("waking"),
				new TypeError("socket hang up"),
				apiError(503, "unavailable"),
				apiError(429, "rate_limited"),
				server("active"),
			],
			NO_RETRY
		);
		const result = await sdk.servers.waitFor("s1", "active", { intervalMs: 1 });
		expect(result.status).toBe("active");
		expect(calls).toHaveLength(5);
	});

	test("a refusal ends the wait at once", async () => {
		for (const status of [401, 403, 404]) {
			const { calls, client: sdk } = client(
				[apiError(status, "refused"), server("active")],
				NO_RETRY
			);
			const error = await sdk.servers
				.waitFor("s1", "active", { intervalMs: 1 })
				.catch((e: unknown) => e);
			expect(error).toMatchObject({ status });
			expect(calls).toHaveLength(1);
		}
	});

	test("a check that still fails at the time limit is the error", async () => {
		const { client: sdk } = client([apiError(503, "unavailable")], NO_RETRY);
		const error = await sdk.servers
			.waitFor("s1", "active", { intervalMs: 1, timeoutMs: 0 })
			.catch((e: unknown) => e);
		expect(error).toMatchObject({ code: "unavailable" });
	});

	test("an abort during the pause ends the wait at once", async () => {
		const abort = new AbortController();
		const { calls, client: sdk } = client([server("waking")], NO_RETRY);
		// The pause is far longer than the time limit of a test.
		const waiting = sdk.servers.waitFor("s1", "active", {
			intervalMs: 600_000,
			signal: abort.signal,
		});
		const reason = new Error("stop waiting");
		setTimeout(() => abort.abort(reason), 1);
		await expect(waiting).rejects.toThrow();
		expect(abort.signal.reason).toBe(reason);
		expect(calls).toHaveLength(1);
	});

	test("can wait for the game itself, not only the machine", async () => {
		const { calls, client: sdk } = client([
			server("active", "starting"),
			server("active", "running"),
		]);
		const result = await sdk.servers.waitFor(
			"s1",
			(s) => s.powerState === "running",
			{ intervalMs: 1 }
		);
		expect(result.powerState).toBe("running");
		expect(calls).toHaveLength(2);
	});
});
