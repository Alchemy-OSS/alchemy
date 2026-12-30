/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { routes, safeNextPath } from "./routes";

describe("safeNextPath", () => {
	test("allows relative paths", () => {
		expect(safeNextPath("/deploy?game=tf2")).toBe("/deploy?game=tf2");
	});
	test("rejects external and protocol-relative targets", () => {
		expect(safeNextPath("https://evil.example")).toBe("/dashboard");
		expect(safeNextPath("//evil.example")).toBe("/dashboard");
		expect(safeNextPath("/\\evil.example")).toBe("/dashboard");
		expect(safeNextPath(null)).toBe("/dashboard");
	});
	test("rejects targets that leave the panel once parsed", () => {
		for (const next of [
			"/\t/evil.example",
			"/\n/evil.example",
			"/\r/evil.example",
			"/\t\\evil.example",
			"/\t//evil.example",
			"/.//evil.example",
			"/deploy/..//evil.example",
			"/%2e//evil.example",
			"\t//evil.example",
			" //evil.example",
			"//[",
		]) {
			expect(String(safeNextPath(next))).toBe("/dashboard");
		}
	});
	test("what it returns always resolves inside the panel", () => {
		for (const next of [
			"/\tdeploy",
			"/deploy/../account",
			"/@evil.example",
			"/deploy?back=//evil.example",
			"/deploy#//evil.example",
		]) {
			const path = String(safeNextPath(next));
			expect(new URL(path, "https://panel.test").origin).toBe(
				"https://panel.test"
			);
			expect(path.startsWith("/")).toBe(true);
			expect(path.startsWith("//")).toBe(false);
		}
	});
	test("keeps the query, the hash and encoded characters", () => {
		const next = "/servers/a%2Fb?tab=files&path=%2Fcfg#top";
		expect(String(safeNextPath(next))).toBe(next);
	});
});

describe("routes", () => {
	test("deploy builds query strings", () => {
		expect(routes.deploy()).toBe("/deploy");
		expect(routes.deploy({ game: "cs2", plan: "ember" })).toBe(
			"/deploy?game=cs2&plan=ember"
		);
	});
	test("login encodes next", () => {
		expect(routes.login("/deploy?game=cs2")).toBe(
			"/login?next=%2Fdeploy%3Fgame%3Dcs2"
		);
	});
	test("signup is its own page and encodes next", () => {
		expect(routes.signup()).toBe("/signup");
		expect(routes.signup("/deploy?game=cs2")).toBe(
			"/signup?next=%2Fdeploy%3Fgame%3Dcs2"
		);
	});
});

describe("invite route", () => {
	test("encodes the token and survives safeNextPath", () => {
		const path: string = routes.invite("abc_DEF-123");
		expect(path).toBe("/invite/abc_DEF-123");
		expect(String(safeNextPath(path))).toBe(path);
		expect(String(routes.invite("a/b"))).toBe("/invite/a%2Fb");
	});
});
