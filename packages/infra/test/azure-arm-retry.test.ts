import { describe, expect, test } from "bun:test";

import {
	type ArmClientOptions,
	ArmError,
	createArmClient,
} from "../src/azure-arm";

/**
 * #64: every ARM request (and the Entra sign-in) has a timeout; GET, PUT
 * and DELETE are retried on 429, 5xx, network errors and timeouts, POST
 * and PATCH only on 429.
 */

type Answer = number | "hang" | "network";

const hang = (init: RequestInit | undefined): Promise<Response> =>
	new Promise((_resolve, reject) => {
		const signal = init?.signal;
		signal?.addEventListener("abort", () => reject(signal.reason));
	});

/**
 * A client whose ARM requests answer `answers` in turn (the last one
 * repeats); `state.tries` counts them, the sign-in is not counted.
 */
function scripted(
	answers: Answer[],
	extra: Partial<ArmClientOptions> & { onTry?: () => void; token?: "hang" } = {}
) {
	const { onTry, token, ...rest } = extra;
	const state = { tries: 0, waits: [] as number[] };
	const fetch = ((input: string, init?: RequestInit) => {
		if (String(input).includes("/oauth2/v2.0/token")) {
			return token === "hang"
				? hang(init)
				: Promise.resolve(
						Response.json({ access_token: "bearer-token", expires_in: 3600 })
					);
		}
		const answer = answers[Math.min(state.tries, answers.length - 1)];
		state.tries += 1;
		onTry?.();
		if (answer === "hang") {
			return hang(init);
		}
		if (answer === "network") {
			return Promise.reject(new TypeError("fetch failed"));
		}
		return Promise.resolve(
			answer === 200
				? Response.json({ id: "vm" })
				: new Response("busy", { status: answer })
		);
	}) as typeof globalThis.fetch;
	const client = createArmClient({
		clientId: "client",
		clientSecret: "client-secret-value",
		fetch,
		requestTimeoutMs: 50,
		sleep: (ms) => {
			state.waits.push(ms);
			return Promise.resolve();
		},
		tenantId: "tenant",
		tokenTimeoutMs: 50,
		...rest,
	});
	return { client, state };
}

const PATH = "/subscriptions/s/resourceGroups/g/providers/X/y/z";
const request = (method: "GET" | "PATCH" | "POST" | "PUT") => ({
	apiVersion: "1",
	method,
	path: PATH,
	...(method === "GET" ? {} : { body: {} }),
});

const failure = (promise: Promise<unknown>): Promise<ArmError> =>
	promise.then(
		() => {
			throw new Error("expected a failure");
		},
		(error: unknown) => error as ArmError
	);

describe("ARM timeouts", () => {
	test("a hanging GET times out and is retried, then fails with 504", async () => {
		const { client, state } = scripted(["hang"]);
		const error = await failure(client.call(request("GET")));
		expect(error).toBeInstanceOf(ArmError);
		expect(error.status).toBe(504);
		expect(error.code).toBe("RequestTimeout");
		// The first try and 5 retries.
		expect(state.tries).toBe(6);
	});

	test("a hanging GET that recovers succeeds", async () => {
		const { client, state } = scripted(["hang", 200]);
		expect(await client.call(request("GET"))).toEqual({ id: "vm" });
		expect(state.tries).toBe(2);
	});

	test("a hanging POST times out once and is not sent again", async () => {
		const { client, state } = scripted(["hang"]);
		const error = await failure(client.call(request("POST")));
		expect(error.code).toBe("RequestTimeout");
		expect(state.tries).toBe(1);
	});

	test("a hanging sign-in times out", async () => {
		const { client, state } = scripted([200], { token: "hang" });
		const error = await failure(client.call(request("GET")));
		expect(error.status).toBe(504);
		expect(error.message).toContain("Entra sign-in");
		expect(state.tries).toBe(0);
	});
});

describe("ARM retries", () => {
	test("a GET is retried on 503 and a network error, then succeeds", async () => {
		const { client, state } = scripted([503, "network", 200]);
		expect(await client.call(request("GET"))).toEqual({ id: "vm" });
		expect(state.tries).toBe(3);
		expect(state.waits).toEqual([2000, 4000]);
	});

	test("a PUT is retried on 503", async () => {
		const { client, state } = scripted([503, 200]);
		expect(await client.call(request("PUT"))).toEqual({ id: "vm" });
		expect(state.tries).toBe(2);
	});

	test("POST and PATCH are not retried on 503 or a network error", async () => {
		for (const method of ["POST", "PATCH"] as const) {
			const busy = scripted([503, 200]);
			// biome-ignore lint/performance/noAwaitInLoops: one method after the other
			expect((await failure(busy.client.call(request(method)))).status).toBe(
				503
			);
			expect(busy.state.tries).toBe(1);
			const down = scripted(["network", 200]);
			await expect(down.client.call(request(method))).rejects.toThrow(
				"fetch failed"
			);
			expect(down.state.tries).toBe(1);
		}
	});

	test("a POST is retried on 429 (not processed)", async () => {
		const { client, state } = scripted([429, 200]);
		expect(await client.call(request("POST"))).toEqual({ id: "vm" });
		expect(state.tries).toBe(2);
	});
});

describe("ARM caller abort", () => {
	test("the caller's abort stops a GET at once, without a retry", async () => {
		const controller = new AbortController();
		const { client, state } = scripted(["hang"], {
			onTry: () => queueMicrotask(() => controller.abort()),
			signal: controller.signal,
		});
		const error = await failure(client.call(request("GET")));
		expect((error as unknown as Error).name).toBe("AbortError");
		expect(state.tries).toBe(1);
	});
});
