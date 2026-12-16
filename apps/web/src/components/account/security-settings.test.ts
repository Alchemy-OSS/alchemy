import { describe, expect, it } from "bun:test";

import {
	emailChangeBlock,
	parseEmailChangeResult,
	securityErrorMessage,
	toSecurityError,
} from "./security-settings";

describe("securityErrorMessage", () => {
	it("says the current password was wrong", () => {
		expect(
			securityErrorMessage({
				code: "INVALID_PASSWORD",
				message: "Invalid password",
				status: 400,
			})
		).toBe("That is not your current password");
	});

	it("asks to wait when there were too many tries", () => {
		expect(
			securityErrorMessage({
				message: "Too many requests. Please try again later.",
				status: 429,
			})
		).toBe("Too many tries. Wait a few minutes and try again.");
	});

	it("says when the session has ended", () => {
		expect(securityErrorMessage({ status: 401 })).toBe(
			"You are signed out. Sign in and try again."
		);
	});

	it("says when the account has no password", () => {
		for (const code of ["CREDENTIAL_ACCOUNT_NOT_FOUND", "PASSWORD_NOT_SET"]) {
			expect(securityErrorMessage({ code, status: 400 })).toBe(
				"This account has no password yet. Reload the page."
			);
		}
	});

	it("keeps the server's sentence for anything else", () => {
		expect(
			securityErrorMessage({
				code: "PASSWORD_TOO_SHORT",
				message: "Password too short",
				status: 400,
			})
		).toBe("Password too short");
	});
});

describe("toSecurityError", () => {
	it("keeps the status and code, so a missing route is recognised", () => {
		const error = toSecurityError({ status: 404, statusText: "Not Found" });
		expect(error.status).toBe(404);
		expect(error.code).toBe("auth_error");
		expect(error.message).toBe("Not Found");
	});
});

describe("emailChangeBlock", () => {
	it("offers no change that could never complete", () => {
		expect(emailChangeBlock({ emailChange: false, hasPassword: true })).toBe(
			"no-mail"
		);
		expect(emailChangeBlock({ emailChange: true, hasPassword: false })).toBe(
			"no-password"
		);
	});

	it("is open with mail and a password", () => {
		expect(
			emailChangeBlock({ emailChange: true, hasPassword: true })
		).toBeNull();
	});
});

describe("parseEmailChangeResult", () => {
	it("reads only the two results a link can have", () => {
		expect(parseEmailChangeResult("done")).toBe("done");
		expect(parseEmailChangeResult("invalid")).toBe("invalid");
		expect(parseEmailChangeResult("else")).toBeNull();
		expect(parseEmailChangeResult(null)).toBeNull();
	});
});
