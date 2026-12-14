import { describe, expect, test } from "bun:test";

import { hasMalformedEscape } from "./bad-escape";

describe("hasMalformedEscape", () => {
	test("flags paths that cannot be decoded", () => {
		for (const path of [
			"/invite/%E0",
			"/%E0",
			"/games/%E0",
			"/%",
			"/a/%zz",
			"/a/%C0%AF",
			"/api/servers/%E0%A4%A",
		]) {
			expect(hasMalformedEscape(path)).toBe(true);
		}
	});

	test("leaves well-formed paths alone", () => {
		for (const path of [
			"/",
			"/invite/abc",
			"/games/counter%20strike",
			"/invite/%E2%9C%93",
			"/a%2Fb",
		]) {
			expect(hasMalformedEscape(path)).toBe(false);
		}
	});
});
