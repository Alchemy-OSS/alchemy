import { describe, expect, test } from "bun:test";

import {
	clientApiError,
	HTTP_ERROR_CODE,
	isStartsPaused,
	NETWORK_ERROR_TEXT,
	STARTS_PAUSED_TEXT,
	UNREADABLE_ERROR_TEXT,
} from "./client-errors";
import { STARTS_PAUSED_CODE, STARTS_PAUSED_MESSAGE } from "./starts-paused";

const pausedBody = JSON.stringify({
	error: { code: STARTS_PAUSED_CODE, message: STARTS_PAUSED_MESSAGE },
});

describe("clientApiError", () => {
	test("starts_paused shows the pause sentence, read from the code", () => {
		expect(clientApiError(pausedBody)).toEqual({
			code: STARTS_PAUSED_CODE,
			details: undefined,
			message: STARTS_PAUSED_TEXT,
		});
	});

	test("the code decides, not the English text", () => {
		const renamed = JSON.stringify({
			error: { code: STARTS_PAUSED_CODE, message: "Any other words" },
		});
		expect(clientApiError(renamed).message).toBe(STARTS_PAUSED_TEXT);
		const lookalike = JSON.stringify({
			error: { code: "unavailable", message: STARTS_PAUSED_MESSAGE },
		});
		expect(clientApiError(lookalike)).toEqual({
			code: "unavailable",
			details: undefined,
			message: STARTS_PAUSED_MESSAGE,
		});
	});

	test("another ApiError keeps its code, message and details", () => {
		const body = JSON.stringify({
			error: {
				code: "plan_limit",
				details: { limit: 3 },
				message: "Your plan allows 3 servers",
			},
		});
		expect(clientApiError(body)).toEqual({
			code: "plan_limit",
			details: { limit: 3 },
			message: "Your plan allows 3 servers",
		});
	});

	test("an HTML page never reaches the screen", () => {
		const html =
			"<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head><body>Sorry, you have been blocked</body></html>";
		const error = clientApiError(html);
		expect(error).toEqual({
			code: HTTP_ERROR_CODE,
			message: UNREADABLE_ERROR_TEXT,
		});
		expect(error.message).not.toContain("<");
	});

	test("an empty body, plain text and JSON that is not an ApiError are unreadable", () => {
		for (const text of [
			"",
			"Service Unavailable",
			'{"success":false,"errors":[{"code":1020}]}',
			'{"error":"starts_paused"}',
			'{"error":{"code":5,"message":"x"}}',
			"null",
		]) {
			expect(clientApiError(text)).toEqual({
				code: HTTP_ERROR_CODE,
				message: UNREADABLE_ERROR_TEXT,
			});
		}
	});

	test("the sentences are plain: no em dash, no 'soon'", () => {
		for (const text of [
			NETWORK_ERROR_TEXT,
			STARTS_PAUSED_TEXT,
			UNREADABLE_ERROR_TEXT,
		]) {
			expect(text).not.toContain(String.fromCharCode(0x20_14));
			expect(text.toLowerCase()).not.toContain("soon");
		}
	});
});

describe("isStartsPaused", () => {
	test("reads the code of any error object", () => {
		expect(isStartsPaused({ code: STARTS_PAUSED_CODE })).toBe(true);
		expect(isStartsPaused({ code: "unavailable" })).toBe(false);
		expect(isStartsPaused(new Error(STARTS_PAUSED_MESSAGE))).toBe(false);
		expect(isStartsPaused(null)).toBe(false);
		expect(isStartsPaused("starts_paused")).toBe(false);
	});
});
