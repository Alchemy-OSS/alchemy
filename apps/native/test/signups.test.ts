/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import {
	SIGNUPS_PAUSED_CODE,
	SIGNUPS_PAUSED_MESSAGE,
} from "@alchemy/shared/signups-paused";

import {
	introGameNames,
	introText,
	isSignupsPausedFailure,
	mayBeSignupsPaused,
	SIGN_UP_FAILED_TEXT,
	signUpFailureText,
	signUpView,
	signupsWaitlistBody,
	waitlistLocation,
} from "../lib/signups";

describe("signed-out intro", () => {
	test("names up to four games, then counts the rest", () => {
		expect(
			introGameNames([
				{ shortName: "CS2" },
				{ shortName: "Bedrock" },
				{ shortName: "Minecraft" },
				{ shortName: "TF2" },
				{ shortName: "GMod" },
				{ shortName: "Rust" },
			])
		).toBe("CS2, Bedrock, Minecraft, TF2 and 2 more");
		expect(introGameNames([{ shortName: "CS2" }, { shortName: "TF2" }])).toBe(
			"CS2 and TF2"
		);
		expect(introGameNames([{ shortName: "TF2" }])).toBe("TF2");
	});

	test("says what the web home page says and never names a provider", () => {
		const intro = introText();
		expect(intro).toStartWith(
			`Open-source game server hosting for ${introGameNames(OFFERED_GAME_LIST)}.`
		);
		expect(intro).toContain(
			"Each server gets its own machine and sleeps when nobody plays."
		);
		expect(intro.toLowerCase()).not.toContain("hetzner");
	});
});

describe("signUpView", () => {
	test("paused only when the catalog says so", () => {
		expect(
			signUpView({
				failed: false,
				features: { signupsPaused: true },
				loaded: true,
			})
		).toBe("paused");
		expect(signUpView({ failed: false, features: {}, loaded: true })).toBe(
			"form"
		);
		expect(
			signUpView({ failed: false, features: undefined, loaded: true })
		).toBe("form");
	});

	test("holds the form while loading and shows it when the catalog fails", () => {
		expect(
			signUpView({ failed: false, features: undefined, loaded: false })
		).toBe("checking");
		expect(
			signUpView({ failed: true, features: undefined, loaded: false })
		).toBe("form");
	});
});

describe("sign-up failures", () => {
	const paused = {
		error: { code: SIGNUPS_PAUSED_CODE, message: SIGNUPS_PAUSED_MESSAGE },
		status: 403,
		statusText: "Forbidden",
	};
	const edgeBlock = { status: 403, statusText: "Forbidden" };

	test("the API's signups_paused refusal shows the paused line", () => {
		expect(isSignupsPausedFailure(paused)).toBe(true);
		expect(mayBeSignupsPaused(paused)).toBe(true);
		expect(signUpFailureText(paused)).toBe(SIGNUPS_PAUSED_MESSAGE);
		expect(signUpFailureText({ code: SIGNUPS_PAUSED_CODE, status: 403 })).toBe(
			SIGNUPS_PAUSED_MESSAGE
		);
	});

	test("a 403 without a code may be the pause, and reads as a plain failure", () => {
		expect(isSignupsPausedFailure(edgeBlock)).toBe(false);
		expect(mayBeSignupsPaused(edgeBlock)).toBe(true);
		expect(signUpFailureText(edgeBlock)).toBe(SIGN_UP_FAILED_TEXT);
	});

	test("readable refusals keep their message; the rest never show a status", () => {
		const taken = {
			code: "USER_ALREADY_EXISTS",
			message: "User already exists",
			status: 422,
		};
		expect(mayBeSignupsPaused(taken)).toBe(false);
		expect(signUpFailureText(taken)).toBe("User already exists");
		expect(signUpFailureText({ status: 0 })).toBe(SIGN_UP_FAILED_TEXT);
		expect(signUpFailureText({ code: "x", status: 502 })).toBe(
			SIGN_UP_FAILED_TEXT
		);
		expect(signUpFailureText(null)).toBe(SIGN_UP_FAILED_TEXT);
	});
});

describe("paused sign-up waitlist", () => {
	test("names the first open region", () => {
		expect(waitlistLocation(["hel1", "ash"])).toBe("hel1");
		expect(waitlistLocation(["mars", "ash"])).toBe("ash");
		expect(waitlistLocation([])).toBeNull();
		expect(waitlistLocation(undefined)).toBeNull();
	});

	test("builds the waitlist body or refuses a bad address", () => {
		expect(signupsWaitlistBody(" Player@Example.com ", "hel1")).toEqual({
			email: "player@example.com",
			location: "hel1",
			reason: "signups_paused",
		});
		expect(signupsWaitlistBody("not-an-email", "hel1")).toBeNull();
	});
});
