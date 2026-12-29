/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { routes } from "./routes";
import { SIGNED_IN_HINT_KEY } from "./signed-in-hint";
import { SIGNED_OUT_REDIRECT } from "./signed-out-redirect";

/** Runs the page's script; returns where it went and what storage holds. */
function run(
	stored: Record<string, string>,
	{ broken = false, search = "" } = {}
) {
	const values = new Map(Object.entries(stored));
	const visited: string[] = [];
	const localStorage = {
		getItem: (key: string) => values.get(key) ?? null,
		removeItem: (key: string) => values.delete(key),
		setItem: (key: string, value: string) => {
			if (broken) {
				throw new Error("QuotaExceededError");
			}
			values.set(key, value);
		},
	};
	const location = {
		pathname: "/deploy",
		replace: (href: string) => visited.push(href),
		search,
	};
	new Function("localStorage", "location", SIGNED_OUT_REDIRECT)(
		localStorage,
		location
	);
	return { stored: Object.fromEntries(values), visited };
}

describe("SIGNED_OUT_REDIRECT", () => {
	test("goes to the same sign-in address as the auth guard", () => {
		expect(run({}).visited).toEqual([routes.login("/deploy")]);
		expect(run({}, { search: "?game=tf2&plan=a" }).visited).toEqual([
			routes.login("/deploy?game=tf2&plan=a"),
		]);
	});

	test("leaves nothing in the browser", () => {
		expect(run({}).stored).toEqual({});
	});

	test("stays for a browser that was signed in", () => {
		expect(run({ [SIGNED_IN_HINT_KEY]: "1" }).visited).toEqual([]);
	});

	test("stays where storage cannot keep the hint: it would go in a circle", () => {
		expect(run({}, { broken: true }).visited).toEqual([]);
	});
});
