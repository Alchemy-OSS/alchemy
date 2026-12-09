import { describe, expect, test } from "bun:test";

import {
	isEmailNotVerified,
	RESEND_COOLDOWN_SECONDS,
	resendErrorMessage,
	verificationCallbackURL,
} from "./verify-email";

describe("check your email", () => {
	test("only the unverified sign-in error opens it", () => {
		expect(
			isEmailNotVerified({ code: "EMAIL_NOT_VERIFIED", status: 403 })
		).toBe(true);
		expect(
			isEmailNotVerified({ code: "INVALID_EMAIL_OR_PASSWORD", status: 401 })
		).toBe(false);
		expect(isEmailNotVerified(null)).toBe(false);
	});

	test("the button waits long enough for Better Auth's 3 a minute", () => {
		expect(RESEND_COOLDOWN_SECONDS).toBeGreaterThanOrEqual(20);
	});

	test("a rate limit gets plain words, other errors keep the server's", () => {
		expect(resendErrorMessage(429)).toContain("Wait a minute");
		expect(resendErrorMessage(500)).toBeNull();
	});

	test("the link lands on the page the form came from", () => {
		expect(verificationCallbackURL("https://alchemy.test", "/dashboard")).toBe(
			"https://alchemy.test/dashboard"
		);
	});
});
