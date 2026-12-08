import { describe, expect, test } from "bun:test";
import {
	STARTS_PAUSED_CODE as SHARED_CODE,
	STARTS_PAUSED_MESSAGE,
	STARTS_PAUSED_STATUS,
} from "@alchemy/shared/starts-paused";

import { ApiError, isApiError, STARTS_PAUSED_CODE } from "../src/index";
import { client, json } from "./fake-fetch";

/**
 * The 503 `starts_paused` of the API (`SERVER_STARTS_PAUSED`) as the SDK
 * hands it to a caller: one typed error, never repeated.
 */

const refused = () =>
	json(
		{ error: { code: SHARED_CODE, message: STARTS_PAUSED_MESSAGE } },
		{ status: STARTS_PAUSED_STATUS }
	);

describe("starts paused", () => {
	test("the SDK's code is the API's", () => {
		expect(STARTS_PAUSED_CODE).toBe(SHARED_CODE);
		expect(STARTS_PAUSED_CODE).toBe("starts_paused");
	});

	test("a refused start is an ApiError with startsPaused and the API's sentence", async () => {
		const { calls, client: sdk } = client([refused()]);
		const error = await sdk.servers.start("s1").catch((e) => e);
		expect(error).toBeInstanceOf(ApiError);
		expect(isApiError(error, STARTS_PAUSED_CODE)).toBe(true);
		expect(error.startsPaused).toBe(true);
		expect(error.status).toBe(503);
		expect(error.message).toBe(
			"Starting new servers is paused for maintenance (503 starts_paused)"
		);
		expect(calls).toHaveLength(1);
	});

	test("a read answered with it is not repeated (it is a state, not an outage)", async () => {
		const { calls, client: sdk } = client([refused(), json({ servers: [] })]);
		const error = await sdk.servers.list().catch((e) => e);
		expect(error.startsPaused).toBe(true);
		expect(calls).toHaveLength(1);
	});

	test("other errors are not starts paused", async () => {
		const { client: sdk } = client([
			json(
				{ error: { code: "agent_offline", message: "asleep" } },
				{ status: 503 }
			),
		]);
		const error = await sdk.servers.stats("s1").catch((e) => e);
		expect(error.startsPaused).toBe(false);
	});
});
