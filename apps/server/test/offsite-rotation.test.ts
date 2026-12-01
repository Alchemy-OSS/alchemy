import { describe, expect, test } from "bun:test";

import { roomVictims, rotationVictims } from "../src/services/offsite-rotation";

/**
 * Security B6: a copy marked "Always keep" is never removed by slot rotation,
 * neither to make room for a scheduled copy nor by a schedule's `keepLast`.
 */

const copy = (backupId: string, scheduleId: string | null = "nightly") => ({
	backupId,
	scheduleId,
});
const NONE: ReadonlySet<string> = new Set();

describe("room for a new offsite copy", () => {
	test("a free slot needs no victim", () => {
		expect(roomVictims([copy("a")], 2, "nightly", NONE)).toEqual([]);
	});

	test("a manual copy is refused when every slot is used", () => {
		expect(roomVictims([copy("a"), copy("b")], 2, null, NONE)).toBe(
			"slots_full"
		);
	});

	test("a scheduled copy replaces the schedule's oldest copy", () => {
		const remote = [copy("old"), copy("other", "weekly"), copy("new")];
		expect(roomVictims(remote, 3, "nightly", NONE)).toEqual([copy("old")]);
	});

	test("a kept oldest copy stays and the next oldest goes instead", () => {
		const remote = [copy("old"), copy("mid"), copy("new")];
		expect(roomVictims(remote, 3, "nightly", new Set(["old"]))).toEqual([
			copy("mid"),
		]);
	});

	test("refused when only kept copies of the schedule could go", () => {
		const remote = [copy("old"), copy("other", "weekly"), copy("new")];
		expect(roomVictims(remote, 3, "nightly", new Set(["old", "new"]))).toBe(
			"slots_full"
		);
	});
});

describe("keepLast rotation of a schedule", () => {
	const newestFirst = [copy("d"), copy("c"), copy("b"), copy("a")];

	test("removes the copies beyond keepLast", () => {
		expect(rotationVictims(newestFirst, 2, NONE)).toEqual([
			copy("b"),
			copy("a"),
		]);
	});

	test("kept copies neither go nor count toward keepLast", () => {
		expect(rotationVictims(newestFirst, 2, new Set(["c", "a"]))).toEqual([]);
		expect(rotationVictims(newestFirst, 1, new Set(["a"]))).toEqual([
			copy("c"),
			copy("b"),
		]);
	});
});
