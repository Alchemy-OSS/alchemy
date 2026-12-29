import { describe, expect, test } from "bun:test";

import {
	startsHidden,
	startsPausedFor,
	withoutStarts,
} from "./starts-paused-view";

/*
 * While starts are paused no Start, Restart or Wake button is offered (the
 * API refuses them); Stop stays, and the pause sentence shows instead.
 */
describe("starts paused", () => {
	test("the switch applies to platform servers, not exempt ones", () => {
		expect(startsPausedFor({ startsPaused: true })).toBe(true);
		expect(
			startsPausedFor({ startsPaused: true }, { complimentary: null })
		).toBe(true);
		expect(
			startsPausedFor({ startsPaused: true }, { complimentary: { by: "a" } })
		).toBe(false);
		expect(startsPausedFor({ startsPaused: true }, { adopted: true })).toBe(
			false
		);
		expect(startsPausedFor({ startsPaused: true }, { adopted: false })).toBe(
			true
		);
		expect(startsPausedFor({ startsPaused: false })).toBe(false);
		expect(startsPausedFor({})).toBe(false);
	});

	test("paused: start, restart and wake are dropped, stop stays", () => {
		expect(withoutStarts(["restart", "stop"], true)).toEqual(["stop"]);
		expect(withoutStarts(["start"], true)).toEqual([]);
		expect(withoutStarts(["wake"], true)).toEqual([]);
		expect(withoutStarts(["stop"], true)).toEqual(["stop"]);
	});

	test("not paused: every action stays", () => {
		expect(withoutStarts(["restart", "stop"], false)).toEqual([
			"restart",
			"stop",
		]);
	});

	test("the pause note shows only when a start was hidden", () => {
		expect(startsHidden(["start"], true)).toBe(true);
		expect(startsHidden(["restart", "stop"], true)).toBe(true);
		expect(startsHidden(["stop"], true)).toBe(false);
		expect(startsHidden(["start"], false)).toBe(false);
		expect(startsHidden([], true)).toBe(false);
	});
});
