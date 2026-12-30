import { describe, expect, test } from "bun:test";

import {
	type DeferredRun,
	ScheduleTriggerEngine,
	type TriggerSchedule,
} from "../src/services/schedule-triggers";

/** Issues #248 and #285: "after" runs outlive a stop and a crash. */

const SERVER = "s1";
const A = "a".repeat(24);
const B = "b".repeat(24);
const C = "c".repeat(24);

function engineWith(schedules: TriggerSchedule[]) {
	const store = { down: false };
	const deferred: DeferredRun[] = [];
	const started: string[] = [];
	const timers = new Set<number>();
	const engine = new ScheduleTriggerEngine({
		clearTimer: (timer) => {
			timers.delete(timer as unknown as number);
		},
		defer: (run) => {
			if (store.down) {
				return Promise.reject(new Error("database is down"));
			}
			deferred.push(run);
			return Promise.resolve();
		},
		findSchedules: () => Promise.resolve(schedules),
		loadServer: () =>
			Promise.resolve({ desiredState: "running", status: "active" }),
		run: ({ scheduleId }) => {
			started.push(scheduleId);
			return Promise.resolve(true);
		},
		setTimer: () => {
			const id = timers.size + 1;
			timers.add(id);
			return id as unknown as ReturnType<typeof setTimeout>;
		},
	});
	const runFinished = (scheduleId: string) =>
		engine.runFinished({
			depth: 0,
			scheduleId,
			serverId: SERVER,
			status: "succeeded",
		});
	return { deferred, engine, runFinished, started, store, timers };
}

const after = (
	id: string,
	scheduleId: string,
	delaySeconds = 0
): TriggerSchedule => ({
	enabled: true,
	id,
	name: id.slice(0, 1),
	trigger: { delaySeconds, kind: "after", on: "any", scheduleId },
});

describe("stopping the trigger engine", () => {
	test("a run that could not be stored waits here and is handed over", async () => {
		const { deferred, engine, runFinished, store, timers } = engineWith([
			after(B, A, 120),
		]);
		store.down = true;
		await runFinished(A);
		expect(deferred).toEqual([]);
		expect(timers.size).toBe(1);
		store.down = false;
		await engine.stop();
		expect(timers.size).toBe(0);
		expect(deferred.map((run) => run.scheduleId)).toEqual([B]);
	});

	test("delayed runs are stored at once, others when it stops", async () => {
		const { deferred, engine, runFinished, started, timers } = engineWith([
			after(B, A, 120),
			after(C, B),
		]);
		const before = Date.now();
		await runFinished(A);
		// A crash from here on does not lose it.
		expect(deferred.map((run) => run.scheduleId)).toEqual([B]);
		await engine.stop();
		await runFinished(B);
		expect(started).toEqual([]);
		expect(timers.size).toBe(0);
		expect(deferred.map((run) => run.scheduleId)).toEqual([B, C]);
		expect(deferred[0]?.depth).toBe(1);
		const startsAt = deferred.map((run) => run.startAt.getTime());
		expect(startsAt[0]).toBeGreaterThanOrEqual(before + 120_000);
		expect(startsAt[1]).toBeLessThanOrEqual(Date.now());
	});

	test("an event after the stop starts nothing", async () => {
		const { deferred, engine, started } = engineWith([
			{
				enabled: true,
				id: A,
				name: "Hello",
				trigger: { event: "server_started", kind: "event" },
			},
		]);
		await engine.stop();
		await engine.powerChanged(SERVER, "stopped", "running");
		expect(started).toEqual([]);
		expect(deferred).toEqual([]);
	});
});
