import { describe, expect, test } from "bun:test";

import {
	ERROR_ID_LENGTH,
	formatErrorReport,
	isValidRequestId,
	newErrorId,
	newRequestId,
	pageWithoutSecrets,
	resolveRequestId,
	scrubSecrets,
	shortErrorId,
	stripUrlQuery,
	UNKNOWN_VERSION,
	versionLabel,
} from "./tracing";

const SHORT_ID = /^[0-9a-f]{8}$/;

describe("request ids", () => {
	test("a well formed incoming id is kept", () => {
		expect(resolveRequestId("abc12345-def")).toBe("abc12345-def");
		const uuid = newRequestId();
		expect(resolveRequestId(uuid)).toBe(uuid);
	});

	test("a missing, short, long or odd id is replaced by a new one", () => {
		for (const bad of [
			undefined,
			null,
			"",
			"short",
			"x".repeat(65),
			"has space in it",
			"line\nbreak-id",
			"<script>alert(1)</script>",
		]) {
			const id = resolveRequestId(bad);
			expect(id).not.toBe(bad as string);
			expect(isValidRequestId(id)).toBe(true);
		}
	});

	test("new ids differ", () => {
		expect(newRequestId()).not.toBe(newRequestId());
	});
});

describe("error ids", () => {
	test("the short id is the first characters of the request id, lower case", () => {
		expect(shortErrorId("ABCDEF12-3456-7890-abcd-ef1234567890")).toBe(
			"abcdef12"
		);
		expect(shortErrorId(newRequestId())).toHaveLength(ERROR_ID_LENGTH);
	});

	test("a new error id is short hex", () => {
		expect(newErrorId()).toMatch(SHORT_ID);
		expect(newErrorId()).not.toBe(newErrorId());
	});

	test("the version falls back to dev", () => {
		expect(versionLabel("a1b2c3d4e5f6")).toBe("a1b2c3d4e5f6");
		expect(versionLabel("")).toBe(UNKNOWN_VERSION);
		expect(versionLabel(undefined)).toBe(UNKNOWN_VERSION);
	});

	test("the copied report has the id, version, page and time", () => {
		const text = formatErrorReport({
			errorId: "1a2b3c4d",
			page: "https://alchemy.titan.tf/dashboard",
			requestId: "1a2b3c4d-0000-4000-8000-000000000000",
			time: new Date("2026-12-14T01:02:03.000Z"),
			version: "a1b2c3d4e5f6",
		});
		expect(text).toBe(
			[
				"Error id: 1a2b3c4d",
				"Request id: 1a2b3c4d-0000-4000-8000-000000000000",
				"Version: a1b2c3d4e5f6",
				"Page: https://alchemy.titan.tf/dashboard",
				"Time: 2026-12-14T01:02:03.000Z",
			].join("\n")
		);
	});

	test("the report leaves out a request id equal to the error id and a missing page", () => {
		const text = formatErrorReport({
			errorId: "1a2b3c4d",
			requestId: "1a2b3c4d",
			time: new Date("2026-12-14T01:02:03.000Z"),
			version: "",
		});
		expect(text).toBe(
			"Error id: 1a2b3c4d\nVersion: dev\nTime: 2026-12-14T01:02:03.000Z"
		);
	});
});

describe("scrubSecrets", () => {
	test("removes emails, bearer tokens, JWTs and password pairs", () => {
		const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.c2lnbmF0dXJl";
		const out = scrubSecrets(
			`fail for jo@example.com with Bearer abcdef123456 and ${jwt} password=hunter22 token: "abc123xyz" alch_abcdefghijklmnop`
		);
		expect(out).not.toContain("jo@example.com");
		expect(out).not.toContain("abcdef123456");
		expect(out).not.toContain("eyJhbGci");
		expect(out).not.toContain("hunter22");
		expect(out).not.toContain("abc123xyz");
		expect(out).not.toContain("abcdefghijklmnop");
		expect(out).toContain("[email]");
	});

	test("leaves ordinary text alone", () => {
		expect(scrubSecrets("TypeError: x is undefined at app.js:10:5")).toBe(
			"TypeError: x is undefined at app.js:10:5"
		);
	});
});

describe("stripUrlQuery", () => {
	test("drops the query and the hash", () => {
		expect(stripUrlQuery("https://a.tf/p?token=1#x")).toBe("https://a.tf/p");
		expect(stripUrlQuery("/p#x")).toBe("/p");
		expect(stripUrlQuery("/p")).toBe("/p");
	});
});

describe("pageWithoutSecrets", () => {
	test("replaces invite and password reset tokens", () => {
		expect(pageWithoutSecrets("https://a.tf/invite/secret123")).toBe(
			"https://a.tf/invite/[redacted]"
		);
		expect(pageWithoutSecrets("https://a.tf/invite/secret123/x?y=1")).toBe(
			"https://a.tf/invite/[redacted]/x"
		);
		expect(pageWithoutSecrets("https://a.tf/reset-password?token=abc")).toBe(
			"https://a.tf/reset-password"
		);
		expect(pageWithoutSecrets("https://a.tf/reset-password/abc#t")).toBe(
			"https://a.tf/reset-password/[redacted]"
		);
		expect(pageWithoutSecrets("/api/invites/tok/accept")).toBe(
			"/api/invites/[redacted]/accept"
		);
	});

	test("leaves other pages alone", () => {
		expect(pageWithoutSecrets("https://a.tf/servers/abc")).toBe(
			"https://a.tf/servers/abc"
		);
		expect(pageWithoutSecrets("https://a.tf/invite")).toBe(
			"https://a.tf/invite"
		);
		expect(pageWithoutSecrets("https://a.tf/x/invite/abc")).toBe(
			"https://a.tf/x/invite/abc"
		);
	});
});
