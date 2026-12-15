import { describe, expect, test } from "bun:test";

import { matchesQuery, queryWords, searchItems } from "./word-search";

const same = (text: string) => text;

describe("word search", () => {
	test("a search splits into lower-case words", () => {
		expect(queryWords("  Left  4 Dead ")).toEqual(["left", "4", "dead"]);
		expect(queryWords("Counter-Strike: 2")).toEqual(["counter", "strike", "2"]);
		expect(queryWords("   ")).toEqual([]);
	});

	test("every word must start a word, in any order and any case", () => {
		const text = "Counter-Strike 2 cs2 shooter";
		expect(matchesQuery(text, "counter")).toBe(true);
		expect(matchesQuery(text, "STRIKE coun")).toBe(true);
		expect(matchesQuery(text, "cs2")).toBe(true);
		expect(matchesQuery(text, "counter valheim")).toBe(false);
		expect(matchesQuery("7 days to die survival", "val")).toBe(false);
		expect(matchesQuery("7 days to die survival", "surv")).toBe(true);
		expect(matchesQuery(text, "")).toBe(true);
	});

	test("a blank search keeps every item in its order", () => {
		const texts = ["b", "a", "c"];
		expect(searchItems(texts, "", same)).toEqual(texts);
		expect(searchItems(texts, "  ", same)).toEqual(texts);
	});

	test("items whose text starts with the search come first", () => {
		const texts = ["ark survival", "day of dragons", "valheim survival"];
		expect(searchItems(texts, "val", same)).toEqual(["valheim survival"]);
		expect(searchItems(texts, "surv", same)).toEqual([
			"ark survival",
			"valheim survival",
		]);
		const days = ["7 days to die", "day of dragons"];
		expect(searchItems(days, "day", same)).toEqual([
			"day of dragons",
			"7 days to die",
		]);
	});
});
