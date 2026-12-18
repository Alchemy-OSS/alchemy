/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { anyText, oneOf, searchWith } from "./url-param";

describe("searchWith", () => {
	test("sets a value and keeps the other params", () => {
		expect(searchWith("?path=%2Fworld", "sort", "name", "created")).toBe(
			"?path=%2Fworld&sort=name"
		);
	});

	test("replaces a value already there", () => {
		expect(searchWith("?genre=survival", "genre", "shooter", "all")).toBe(
			"?genre=shooter"
		);
	});

	test("drops the param at its default, leaving a bare address", () => {
		expect(searchWith("?genre=survival", "genre", "all", "all")).toBe("");
		expect(searchWith("?genre=survival&q=x", "genre", "all", "all")).toBe(
			"?q=x"
		);
	});

	test("drops the param when the value is empty", () => {
		expect(searchWith("?person=u1", "person", "", "all")).toBe("");
	});
});

describe("oneOf", () => {
	const parse = oneOf(["all", "errors", "chat"] as const, "all");

	test("accepts a known value", () => {
		expect(parse("errors")).toBe("errors");
	});

	test("reads a missing or unknown value as the default", () => {
		expect(parse(null)).toBe("all");
		expect(parse("everything")).toBe("all");
		expect(parse("")).toBe("all");
	});
});

describe("anyText", () => {
	test("keeps an id and reads nothing as the default", () => {
		const parse = anyText("all");
		expect(parse("user-1")).toBe("user-1");
		expect(parse(null)).toBe("all");
		expect(parse("")).toBe("all");
	});
});

describe("search text in the address", () => {
	const parse = anyText("");

	test("round-trips typed text, spaces and all, next to other params", () => {
		const search = searchWith("?genre=survival", "q", "space eng", "");
		expect(search).toBe("?genre=survival&q=space+eng");
		expect(parse(new URLSearchParams(search).get("q"))).toBe("space eng");
	});

	test("clearing the box leaves the other params alone", () => {
		expect(searchWith("?genre=survival&q=rust", "q", "", "")).toBe(
			"?genre=survival"
		);
		expect(parse(new URLSearchParams("?genre=survival").get("q"))).toBe("");
	});
});
