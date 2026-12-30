/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { DELETION_UNFINISHED_TEXT, deletionFailure } from "./account-data";
import { ApiRequestError } from "./api-request";

const error = new ApiRequestError(503, "unavailable", "Try later");

describe("a request for account deletion that failed (#224)", () => {
	test("says it is scheduled when the API says so", () => {
		const deletion = {
			pendingServerTeardowns: 0,
			purgeAt: "2026-02-01T00:00:00.000Z",
			requestedAt: "2026-01-01T00:00:00.000Z",
			state: "scheduled" as const,
		};
		expect(deletionFailure(error, { deletion })).toEqual({
			scheduled: true,
			text: DELETION_UNFINISHED_TEXT,
		});
	});

	test("gives the reason when nothing was scheduled", () => {
		for (const account of [undefined, {}]) {
			expect(deletionFailure(error, account)).toEqual({
				scheduled: false,
				text: "Could not delete the account: Try later",
			});
		}
	});
});
