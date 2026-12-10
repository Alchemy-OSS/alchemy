import { describe, expect, test } from "bun:test";
import { Types } from "mongoose";

import { ApiHttpError } from "../src/lib/errors";
import {
	FINAL_METER_TRIES,
	meterBeforeDelete,
} from "../src/services/server-delete";

/**
 * Security LOW (final meter on delete): the usage meter before a delete is
 * tried again on a failure, and when every try fails the delete is refused
 * (503) instead of the minutes since the last tick being dropped.
 */

describe("meterBeforeDelete", () => {
	const serverId = new Types.ObjectId();

	test("a failed final meter is tried again, with a growing wait", async () => {
		let calls = 0;
		const waits: number[] = [];
		await meterBeforeDelete(serverId, {
			meter: (id) => {
				calls += 1;
				expect(id).toBe(serverId);
				return calls < FINAL_METER_TRIES
					? Promise.reject(new Error("mongo down"))
					: Promise.resolve();
			},
			sleep: (ms) => {
				waits.push(ms);
				return Promise.resolve();
			},
		});
		expect(calls).toBe(FINAL_METER_TRIES);
		expect(waits).toEqual([1000, 2000]);
	});

	test("when every try fails the delete is refused, not the minutes dropped", async () => {
		let calls = 0;
		const error = await meterBeforeDelete(serverId, {
			meter: () => {
				calls += 1;
				return Promise.reject(new Error("mongo down"));
			},
			sleep: () => Promise.resolve(),
		}).catch((caught: unknown) => caught);
		expect(calls).toBe(FINAL_METER_TRIES);
		expect(error).toBeInstanceOf(ApiHttpError);
		expect((error as ApiHttpError).status).toBe(503);
		expect((error as ApiHttpError).code).toBe("usage_meter_failed");
	});

	test("a meter that works is called once", async () => {
		let calls = 0;
		await meterBeforeDelete(serverId, {
			meter: () => {
				calls += 1;
				return Promise.resolve();
			},
		});
		expect(calls).toBe(1);
	});
});
