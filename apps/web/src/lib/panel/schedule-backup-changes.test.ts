import { describe, expect, test } from "bun:test";
import { ScheduleStepSchema } from "@alchemy/shared/schedules";

import { withOnlyIfChanged } from "./schedule-backup-changes";
import { stepSummary } from "./schedule-steps";

describe("only if something changed (parity gap 5)", () => {
	const step = {
		keepLast: 5,
		nameTemplate: "Nightly",
		offsite: true,
		type: "backup",
	} as const;

	test("turning it on keeps the other settings; off removes the field", () => {
		const on = withOnlyIfChanged(step, true);
		expect(on).toEqual({ ...step, onlyIfChanged: true });
		const off = withOnlyIfChanged(on, false);
		expect(off).toEqual(step);
		expect("onlyIfChanged" in off).toBe(false);
	});

	test("the step summary says so", () => {
		expect(stepSummary(withOnlyIfChanged(step, true))).toBe(
			'Back up as "Nightly", keep the last 5, only if something changed (+ offsite)'
		);
		expect(stepSummary(step)).toBe(
			'Back up as "Nightly", keep the last 5 (+ offsite)'
		);
	});

	test("saved steps without the field stay valid and off", () => {
		const parsed = ScheduleStepSchema.parse({
			nameTemplate: "Nightly",
			type: "backup",
		});
		expect(parsed.type === "backup" && parsed.onlyIfChanged).toBeUndefined();
		expect(() =>
			ScheduleStepSchema.parse({
				nameTemplate: "Nightly",
				onlyIfChanged: "yes",
				type: "backup",
			})
		).toThrow();
	});
});
