import { beforeEach, describe, expect, test } from "bun:test";

import {
	apiErrorId,
	errorIdOf,
	recentApiFailure,
	recordApiFailure,
	reportText,
	resetErrorReports,
} from "./error-report";

const SHORT_ID = /^[0-9a-f]{8}$/;

describe("error ids on screen", () => {
	beforeEach(() => resetErrorReports());

	test("a Next digest is the error id", () => {
		const error = Object.assign(new Error("x"), { digest: "1234567890" });
		expect(errorIdOf(error)).toBe("1234567890");
	});

	test("without a digest a new 8 character id is made", () => {
		expect(errorIdOf(new Error("x"))).toMatch(SHORT_ID);
		expect(errorIdOf("nope")).toMatch(SHORT_ID);
	});

	test("an API error id is the short request id", () => {
		expect(apiErrorId("ABCDEF12-3456-7890")).toBe("abcdef12");
	});

	test("the copied text names the id and the version", () => {
		const text = reportText({ errorId: "abcdef12" });
		expect(text).toContain("Error id: abcdef12");
		expect(text).toContain("Version: ");
		expect(text).toContain("Time: ");
	});

	test("a toast matches only the recent failure with its message", () => {
		recordApiFailure({ message: "Nope", requestId: "r-12345678", status: 500 });
		expect(recentApiFailure("Nope")?.requestId).toBe("r-12345678");
		expect(recentApiFailure("Other")).toBeNull();
		expect(recentApiFailure("Nope", Date.now() + 31_000)).toBeNull();
	});

	test("a toast that puts what failed before the message matches too", () => {
		recordApiFailure({ message: "Nope", requestId: "r-12345678", status: 500 });
		expect(recentApiFailure("Could not save: Nope")?.requestId).toBe(
			"r-12345678"
		);
		expect(recentApiFailure("Delete failed: Nope")?.requestId).toBe(
			"r-12345678"
		);
		expect(recentApiFailure("Could not save: Nope again")).toBeNull();
		expect(recentApiFailure("Nope: other")).toBeNull();
	});
});
