import { describe, expect, test } from "bun:test";
import {
	CLIENT_CAPABILITIES_HEADER,
	CURRENT_CLIENT_CAPABILITIES,
	CURRENT_VISIBLE_CAPABILITIES,
	formatClientCapabilities,
} from "@alchemy/shared/client-capabilities";

import { CAPABILITIES, CAPABILITIES_HEADER, HttpClient } from "../src/http";
import { ApiError } from "../src/index";
import { LONG_TASKS_CAPABILITY } from "../src/long-tasks";
import { apiError, client, fakeFetch, json } from "./fake-fetch";

/**
 * #194: the SDK says what it can read, so the API leaves nothing out.
 * #196: a read the API could not check waits as long as the API asks.
 */

describe("capabilities", () => {
	test("the SDK's list is the API's, without long tasks", () => {
		expect(CAPABILITIES_HEADER).toBe(CLIENT_CAPABILITIES_HEADER);
		expect(CAPABILITIES).toBe(
			formatClientCapabilities(CURRENT_VISIBLE_CAPABILITIES)
		);
		expect(CAPABILITIES).not.toContain("long-tasks");
		// What a change sends, which the client follows (#242).
		expect(`${CAPABILITIES},${LONG_TASKS_CAPABILITY}`).toBe(
			formatClientCapabilities(CURRENT_CLIENT_CAPABILITIES)
		);
	});

	test("reads and writes send it, with or without a key", async () => {
		const { calls, client: sdk } = client([
			json({ servers: [] }),
			json({ ok: true }),
		]);
		await sdk.servers.list();
		await sdk.servers.command("s1", "say hi");
		const open = fakeFetch([json({ plans: [] })]);
		await new HttpClient({
			baseUrl: "https://api.test",
			fetch: open.fetch,
		}).json("get", "/api/catalog");
		expect(
			[...calls, ...open.calls].map((call) =>
				call.headers.get(CAPABILITIES_HEADER)
			)
		).toEqual([
			CAPABILITIES,
			// #242: a change is followed when the API answers with a task.
			`${CAPABILITIES},${LONG_TASKS_CAPABILITY}`,
			CAPABILITIES,
		]);
	});

	test("a caller's own list wins", async () => {
		const { calls, client: sdk } = client([json({ servers: [] })]);
		await sdk.servers.list({ headers: { [CAPABILITIES_HEADER]: "plans-v5" } });
		expect(calls[0]?.headers.get(CAPABILITIES_HEADER)).toBe("plans-v5");
	});
});

describe("Retry-After on a failed read", () => {
	test("waits as long as the API asks", async () => {
		const { calls, client: sdk } = client([
			apiError(503, "unavailable", { "retry-after": "1" }),
			json({ servers: [] }),
		]);
		const started = performance.now();
		expect(await sdk.servers.list()).toEqual([]);
		// Without the header the first retry comes within half a second.
		expect(performance.now() - started).toBeGreaterThan(900);
		expect(calls).toHaveLength(2);
	});

	test("hands a long wait to the caller", async () => {
		const { calls, client: sdk } = client([
			apiError(503, "unavailable", { "retry-after": "3600" }),
		]);
		const error = await sdk.servers.list().catch((e) => e);
		expect(error).toBeInstanceOf(ApiError);
		expect(error.retryAfterSeconds).toBe(3600);
		expect(calls).toHaveLength(1);
	});
});
