import { describe, expect, test } from "bun:test";

import { activityMessageText, indefiniteArticle, withArticle } from "./words";

describe("indefiniteArticle", () => {
	test("vowel sounds take an", () => {
		for (const word of ["email", "ARK", "Avorion", "Insurgency", "hour"]) {
			expect(indefiniteArticle(word)).toBe("an");
		}
	});

	test("consonant sounds take a", () => {
		for (const word of [
			"discord",
			"slack",
			"webhook",
			"unique",
			"user",
			"one-off",
			"Medium",
		]) {
			expect(indefiniteArticle(word)).toBe("a");
		}
	});

	test("numbers are read out", () => {
		expect(withArticle(80)).toBe("an 80");
		expect(withArticle(8)).toBe("an 8");
		expect(withArticle(11)).toBe("an 11");
		expect(withArticle(18_000)).toBe("an 18000");
		expect(withArticle(160)).toBe("a 160");
		expect(withArticle(30)).toBe("a 30");
		expect(withArticle(100)).toBe("a 100");
		expect(withArticle(110)).toBe("a 110");
	});
});

describe("activityMessageText", () => {
	test("fixes the article of older email channel entries", () => {
		expect(activityMessageText("Added a email notification channel")).toBe(
			"Added an email notification channel"
		);
		expect(activityMessageText("A email channel")).toBe("An email channel");
	});

	test("leaves other messages alone", () => {
		for (const message of [
			"Added a discord notification channel",
			"Added an email notification channel",
			"Changed the email address",
		]) {
			expect(activityMessageText(message)).toBe(message);
		}
	});
});
