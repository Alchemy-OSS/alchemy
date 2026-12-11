import { describe, expect, test } from "bun:test";
import {
	SIGNUPS_PAUSED_CODE,
	SIGNUPS_PAUSED_MESSAGE,
} from "@alchemy/shared/signups-paused";

import { SIGN_UP_FAILED_TEXT, signUpFailureText } from "./sign-up-failure";

/*
 * A sign-up that did not create an account always says so under the button:
 * the form never stays silent, and a proxy's status text ("Forbidden") is
 * never what a person reads.
 */
describe("signUpFailureText", () => {
	test("no answer at all (network error, blocked without CORS)", () => {
		expect(signUpFailureText(null)).toBe(SIGN_UP_FAILED_TEXT);
		expect(signUpFailureText(undefined)).toBe(SIGN_UP_FAILED_TEXT);
		expect(signUpFailureText({ status: 0 })).toBe(SIGN_UP_FAILED_TEXT);
	});

	test("an HTML 403 from the edge (no JSON body)", () => {
		expect(signUpFailureText({ status: 403, statusText: "Forbidden" })).toBe(
			SIGN_UP_FAILED_TEXT
		);
	});

	test("a server error, even with a message", () => {
		expect(
			signUpFailureText({ message: "Internal Server Error", status: 500 })
		).toBe(SIGN_UP_FAILED_TEXT);
		expect(signUpFailureText({ status: 502 })).toBe(SIGN_UP_FAILED_TEXT);
	});

	test("the API's 403 signups_paused shows the pause sentence", () => {
		expect(
			signUpFailureText({
				error: { code: SIGNUPS_PAUSED_CODE, message: "anything" },
				status: 403,
			})
		).toBe(SIGNUPS_PAUSED_MESSAGE);
	});

	test("a readable Better Auth refusal keeps its message", () => {
		expect(
			signUpFailureText({
				code: "USER_ALREADY_EXISTS",
				message: "User already exists. Use another email.",
				status: 422,
			})
		).toBe("User already exists. Use another email.");
	});

	test("a refusal with a code but no message falls back", () => {
		expect(signUpFailureText({ code: "SOMETHING", status: 400 })).toBe(
			SIGN_UP_FAILED_TEXT
		);
	});
});
