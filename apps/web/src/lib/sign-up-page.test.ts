import { describe, expect, test } from "bun:test";

import { signUpPage } from "./sign-up-page";

/* `/signup` shows the waitlist, not the form, while sign-ups are paused. */
describe("signUpPage", () => {
	test("paused: the waitlist instead of the form", () => {
		expect(
			signUpPage({
				data: { features: { signupsPaused: true } },
				isPending: false,
			})
		).toBe("paused");
	});

	test("open, or an API that does not send the flag: the form", () => {
		expect(signUpPage({ data: { features: {} }, isPending: false })).toBe(
			"form"
		);
		expect(
			signUpPage({
				data: { features: { signupsPaused: false } },
				isPending: false,
			})
		).toBe("form");
		expect(signUpPage({ data: {}, isPending: false })).toBe("form");
	});

	test("the catalog is loading: the form is held", () => {
		expect(signUpPage({ data: undefined, isPending: true })).toBe("checking");
	});

	test("the catalog failed: the form (the API's 403 is the backstop)", () => {
		expect(signUpPage({ data: undefined, isPending: false })).toBe("form");
	});
});
