import { describe, expect, test } from "bun:test";

import {
	caretLook,
	isPasswordField,
	LOOK_X,
	LOOK_Y,
	moodForField,
	pointerLook,
	SIGN_UP_STEPS,
	signUpProgress,
} from "./auth-slime";

describe("slime mood", () => {
	test("no focused field: idle", () => {
		expect(moodForField(null)).toBe("idle");
	});
	test("a text field is watched", () => {
		expect(
			moodForField({ autoComplete: "email", type: "email", valueLength: 3 })
		).toBe("watch");
		expect(
			moodForField({
				autoComplete: "one-time-code",
				type: "text",
				valueLength: 0,
			})
		).toBe("watch");
	});
	test("a hidden password is never watched", () => {
		for (const autoComplete of ["current-password", "new-password"]) {
			expect(
				moodForField({ autoComplete, type: "password", valueLength: 9 })
			).toBe("shy");
		}
	});
	test("a password shown in plain text is peeked at", () => {
		expect(
			moodForField({
				autoComplete: "current-password",
				type: "text",
				valueLength: 9,
			})
		).toBe("peek");
	});
	test("password fields are told by autocomplete, not by type", () => {
		expect(isPasswordField({ autoComplete: "new-password" })).toBe(true);
		expect(isPasswordField({ autoComplete: "name" })).toBe(false);
	});
});

describe("slime look", () => {
	test("typing moves the eyes from the left edge to the right", () => {
		expect(caretLook(0)).toBe(-LOOK_X);
		expect(caretLook(13)).toBe(0);
		expect(caretLook(26)).toBe(LOOK_X);
		expect(caretLook(400)).toBe(LOOK_X);
	});
	test("the pointer look stays inside its limits", () => {
		expect(pointerLook(0, 0)).toEqual([0, 0]);
		expect(pointerLook(5000, -5000)).toEqual([LOOK_X, -LOOK_Y]);
		const [x, y] = pointerLook(-130, 130);
		expect(x).toBeCloseTo(-LOOK_X / 2);
		expect(y).toBeCloseTo(LOOK_Y / 2);
	});
});

describe("create-account progress", () => {
	const empty = { acceptTerms: false, email: "", name: "", password: "" };
	test("nothing filled in: no bubbles", () => {
		expect(signUpProgress(empty)).toBe(0);
	});
	test("each finished step adds one", () => {
		expect(signUpProgress({ ...empty, name: "Jo" })).toBe(1);
		expect(signUpProgress({ ...empty, email: "jo@example.com" })).toBe(1);
		expect(signUpProgress({ ...empty, password: "12345678" })).toBe(1);
		expect(signUpProgress({ ...empty, acceptTerms: true })).toBe(1);
	});
	test("half-typed values do not count", () => {
		expect(
			signUpProgress({
				acceptTerms: false,
				email: "jo@example",
				name: " J ",
				password: "1234567",
			})
		).toBe(0);
	});
	test("a complete form reaches every step", () => {
		expect(
			signUpProgress({
				acceptTerms: true,
				email: "jo@example.com",
				name: "Jo",
				password: "12345678",
			})
		).toBe(SIGN_UP_STEPS);
	});
});
