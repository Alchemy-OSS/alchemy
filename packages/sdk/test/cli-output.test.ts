import { describe, expect, test } from "bun:test";
import {
	describeCliError,
	EXIT_CODES,
	exitCodeFor,
	formatCliError,
	UsageError,
	wantsJson,
} from "../src/cli-output";
import {
	AlchemyError,
	ApiError,
	ConnectionError,
	TimeoutError,
} from "../src/errors";

function apiError(code: string, details?: unknown, status = 402): ApiError {
	return new ApiError({
		code,
		details,
		message: `it is ${code}`,
		method: "POST",
		path: "/api/servers",
		status,
	});
}

describe("exit codes", () => {
	test("a wrong command line or a bad setting is a usage error", () => {
		expect(exitCodeFor(new UsageError("Which server?"))).toBe(EXIT_CODES.usage);
		expect(exitCodeFor(new AlchemyError("baseUrl is not a URL"))).toBe(
			EXIT_CODES.usage
		);
	});

	test("an answer that needs a person to approve or pay is code 3", () => {
		for (const code of [
			"approval_required",
			"checkout_required",
			"over_key_limit",
			"wallet_insufficient",
		]) {
			expect(exitCodeFor(apiError(code))).toBe(EXIT_CODES.approvalRequired);
		}
	});

	test("any other API failure, a lost connection or a timeout is code 1", () => {
		expect(exitCodeFor(apiError("not_found", undefined, 404))).toBe(
			EXIT_CODES.apiError
		);
		expect(exitCodeFor(apiError("forbidden", undefined, 403))).toBe(
			EXIT_CODES.apiError
		);
		expect(exitCodeFor(new ConnectionError("refused"))).toBe(
			EXIT_CODES.apiError
		);
		expect(exitCodeFor(new TimeoutError("too slow"))).toBe(EXIT_CODES.apiError);
		expect(exitCodeFor(new Error("bug"))).toBe(EXIT_CODES.apiError);
	});
});

describe("error answers", () => {
	test("an API error keeps its code and carries the approval link and next step", () => {
		expect(
			describeCliError(
				apiError("approval_required", {
					approvalUrl: "https://alchemy.test/approve/1",
					next: "Ask the owner to approve.",
				})
			)
		).toEqual({
			code: "approval_required",
			link: "https://alchemy.test/approve/1",
			message: "it is approval_required (402 approval_required)",
			next: "Ask the owner to approve.",
		});
	});

	test("a link that is not https is never passed on", () => {
		const described = describeCliError(
			apiError("checkout_required", {
				checkoutUrl: "javascript:alert(1)",
			})
		);
		expect(described.link).toBeUndefined();
		expect(
			describeCliError(
				apiError("checkout_required", { checkoutUrl: "http://plain.test" })
			).link
		).toBeUndefined();
	});

	test("usage, timeout and connection errors say what to do next", () => {
		expect(describeCliError(new UsageError("Which server?"))).toMatchObject({
			code: "usage_error",
			next: 'Run "alchemy-sdk --help".',
		});
		expect(describeCliError(new TimeoutError("too slow")).code).toBe("timeout");
		expect(describeCliError(new ConnectionError("refused"))).toMatchObject({
			code: "connection_error",
			next: expect.stringContaining("ALCHEMY_API_URL"),
		});
		expect(describeCliError("thrown text")).toEqual({
			code: "error",
			message: "thrown text",
		});
	});

	test("JSON mode prints one error document on stdout", () => {
		const { stream, text } = formatCliError(
			apiError("wallet_insufficient", {
				approvalUrl: "https://alchemy.test/pay",
			}),
			true
		);
		expect(stream).toBe("stdout");
		expect(JSON.parse(text)).toEqual({
			error: {
				code: "wallet_insufficient",
				link: "https://alchemy.test/pay",
				message: "it is wallet_insufficient (402 wallet_insufficient)",
			},
		});
	});

	test("text mode prints the message, the link and the next step on stderr", () => {
		const { stream, text } = formatCliError(
			apiError("approval_required", {
				approvalUrl: "https://alchemy.test/approve/1",
				next: "Run the command again once it is approved.",
			}),
			false
		);
		expect(stream).toBe("stderr");
		expect(text.split("\n")).toEqual([
			"Error: it is approval_required (402 approval_required)",
			"Open this link: https://alchemy.test/approve/1",
			"Run the command again once it is approved.",
		]);
	});
});

describe("JSON output", () => {
	test("is on when asked for, or when stdout is not a terminal", () => {
		expect(wantsJson(true, true)).toBe(true);
		expect(wantsJson(false, false)).toBe(true);
		expect(wantsJson(false, undefined)).toBe(true);
		expect(wantsJson(false, true)).toBe(false);
	});
});
