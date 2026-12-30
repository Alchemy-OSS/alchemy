import { describe, expect, test } from "bun:test";
import {
	MAX_AFTER_CHAIN_DEPTH,
	type ScheduleStep,
} from "@alchemy/shared/schedules";

import {
	chainCheckNeeded,
	followersOf,
	onceCheckNeeded,
	startChanged,
	stepsChanged,
	timingChanged,
} from "../src/services/schedule-chain";

/** Which schedules a run also starts, and what counts as a real edit. */

const idOf = (index: number) => index.toString(16).padStart(24, "0");
const after = (index: number) => ({
	kind: "after",
	on: "any",
	scheduleId: idOf(index),
});
const node = (index: number, trigger: unknown = null, enabled = true) => ({
	enabled,
	id: idOf(index),
	trigger,
});
const ids = (nodes: { id: string }[]) => nodes.map((n) => n.id);

const STEPS: ScheduleStep[] = [
	{ command: "say hi", type: "command" },
	{ seconds: 60, type: "wait" },
];

describe("followers of a schedule", () => {
	test("follows every link, but not through a disabled schedule", () => {
		const nodes = [
			node(1),
			node(2, after(1)),
			node(3, after(2)),
			node(4, after(1), false),
			node(5, after(4)),
			node(6, after(9)),
		];
		expect(ids(followersOf(nodes, idOf(1)))).toEqual([idOf(2), idOf(3)]);
	});

	test("a loop ends, and a chain stops at the maximum depth", () => {
		const loop = [node(1, after(2)), node(2, after(1))];
		expect(ids(followersOf(loop, idOf(1)))).toEqual([idOf(2)]);
		const long = Array.from({ length: MAX_AFTER_CHAIN_DEPTH + 3 }, (_, i) =>
			node(i + 1, i === 0 ? null : after(i))
		);
		expect(followersOf(long, idOf(1))).toHaveLength(MAX_AFTER_CHAIN_DEPTH);
	});
});

describe("what an edit changes", () => {
	const stored = {
		cron: "0 4 * * *",
		enabled: true,
		steps: STEPS,
		timezone: "UTC",
		trigger: null,
	};

	test("the same steps in another key order are no change", () => {
		const same = JSON.parse(
			'[{"type":"command","command":"say hi"},{"type":"wait","seconds":60}]'
		) as ScheduleStep[];
		expect(stepsChanged(STEPS, same)).toBe(false);
		expect(stepsChanged(STEPS, [...same].reverse())).toBe(true);
		expect(stepsChanged([{ type: "unknown" }], same)).toBe(true);
		expect(startChanged(stored, { ...stored, steps: same })).toBe(false);
		// Old backup steps were stored without the default name.
		const old = [{ type: "backup" }] as unknown as ScheduleStep[];
		expect(stepsChanged(old, old)).toBe(false);
	});

	test("time, trigger and on or off count as a new start", () => {
		expect(startChanged(stored, { ...stored, cron: "0 5 * * *" })).toBe(true);
		expect(startChanged(stored, { ...stored, trigger: after(1) })).toBe(true);
		expect(startChanged({ ...stored, enabled: false }, stored)).toBe(true);
		// The panel sends this kind for a schedule stored without a trigger.
		expect(startChanged(stored, { ...stored, trigger: { kind: "cron" } })).toBe(
			false
		);
	});

	test("other steps do not move the next run", () => {
		const steps: ScheduleStep[] = [{ command: "say new", type: "command" }];
		expect(startChanged(stored, { ...stored, steps })).toBe(true);
		expect(timingChanged(stored, { ...stored })).toBe(false);
		expect(timingChanged(stored, { ...stored, timezone: "Asia/Tokyo" })).toBe(
			true
		);
	});

	test("a date is checked again only when it changed or is switched on", () => {
		const once = (at: string) => ({ at, kind: "once" });
		const on = {
			enabled: true,
			timezone: "UTC",
			trigger: once("2026-12-03T18:00"),
		};
		expect(onceCheckNeeded(on, on)).toBe(false);
		expect(onceCheckNeeded(null, on)).toBe(true);
		expect(onceCheckNeeded({ ...on, enabled: false }, on)).toBe(true);
		expect(onceCheckNeeded(on, { ...on, timezone: "Asia/Tokyo" })).toBe(true);
		const later = { ...on, trigger: once("2026-12-04T18:00") };
		expect(onceCheckNeeded(on, later)).toBe(true);
	});

	test("a changed link or switching on needs the chain check", () => {
		const on = { enabled: true, trigger: after(1) };
		const off = { enabled: false, trigger: after(1) };
		expect(chainCheckNeeded(on, on)).toBe(false);
		expect(chainCheckNeeded(on, off)).toBe(false);
		expect(chainCheckNeeded(off, off)).toBe(false);
		expect(chainCheckNeeded(off, on)).toBe(true);
		expect(chainCheckNeeded(on, { ...on, trigger: after(2) })).toBe(true);
		expect(chainCheckNeeded(null, off)).toBe(true);
	});
});
