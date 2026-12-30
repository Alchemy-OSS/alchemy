import { describe, expect, test } from "bun:test";

import { ApiRequestError } from "@/lib/api-request";
import {
	rateLimitWait,
	sendWithWaits,
	UNNAMED_WAIT_SECONDS,
} from "./rate-limit";

const refused = (status: number, details?: unknown) =>
	new ApiRequestError(status, "refused", "Refused", details);

describe("rateLimitWait", () => {
	test("the time the API names", () => {
		expect(rateLimitWait(refused(429, { retryAfterSeconds: 4 }))).toBe(4);
		expect(rateLimitWait(refused(429, { retryAfterSeconds: 0.1 }))).toBe(1);
	});

	test("a few seconds when it names none", () => {
		expect(rateLimitWait(refused(429))).toBe(UNNAMED_WAIT_SECONDS);
	});

	test("other errors are not worth a wait", () => {
		expect(rateLimitWait(refused(503, { retryAfterSeconds: 4 }))).toBeNull();
		expect(rateLimitWait(new Error("offline"))).toBeNull();
	});
});

describe("sendWithWaits", () => {
	test("gives up when the API keeps refusing", async () => {
		let sent = 0;
		let waits = 0;
		const error = await sendWithWaits(
			() => {
				sent += 1;
				return Promise.reject(refused(429));
			},
			() => {
				waits += 1;
				return Promise.resolve();
			}
		).catch((caught: unknown) => caught);
		expect(rateLimitWait(error)).toBe(UNNAMED_WAIT_SECONDS);
		expect([sent, waits]).toEqual([11, 10]);
	});
});
