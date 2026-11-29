import { describe, expect, test } from "bun:test";
import { NEW_SCHEDULE_ID } from "@alchemy/shared/schedule-triggers";
import { MAX_AFTER_CHAIN_DEPTH } from "@alchemy/shared/schedules";

import { onceRunAt, triggerNextRun } from "../src/scheduler/cron";
import {
	assertTriggerOnSave,
	eventsMayFire,
	noteServerPlayers,
	noteServerPower,
	type ScheduleTriggerDeps,
	ScheduleTriggerEngine,
	scheduleTriggerEngine,
	setScheduleTriggerEngine,
	type TriggerSchedule,
	type TriggerServerState,
} from "../src/services/schedule-triggers";

/**
 * Batch 2 schedule triggers without MongoDB: the engine with fakes (the
 * claim itself is covered by schedule-triggers-mongo.test.ts), the clock
 * of "once" triggers and the checks on save with the chain passed in.
 */

const SERVER = "s1";
const A = "a".repeat(24);
const B = "b".repeat(24);
const C = "c".repeat(24);

type RunInput = Parameters<ScheduleTriggerDeps["run"]>[0];

interface Harness {
	engine: ScheduleTriggerEngine;
	fireTimers: () => Promise<void>;
	runs: RunInput[];
	server: { current: TriggerServerState | null };
	timers: Map<number, { fn: () => void; ms: number }>;
}

function harness(
	schedules: TriggerSchedule[],
	options: { claim?: (input: RunInput) => boolean } = {}
): Harness {
	const runs: RunInput[] = [];
	const timers = new Map<number, { fn: () => void; ms: number }>();
	let nextTimer = 1;
	const server = {
		current: {
			desiredState: "running",
			status: "active",
		} as TriggerServerState | null,
	};
	const engine = new ScheduleTriggerEngine({
		clearTimer: (timer) => {
			timers.delete(timer as unknown as number);
		},
		findSchedules: () => Promise.resolve(schedules),
		loadServer: () => Promise.resolve(server.current),
		run: (input) => {
			runs.push(input);
			return Promise.resolve(options.claim ? options.claim(input) : true);
		},
		setTimer: (fn, ms) => {
			const id = nextTimer;
			nextTimer += 1;
			timers.set(id, { fn, ms });
			return id as unknown as ReturnType<typeof setTimeout>;
		},
	});
	const fireTimers = async () => {
		const due = [...timers.entries()];
		timers.clear();
		for (const [, timer] of due) {
			timer.fn();
		}
		// Let the async work of the timers settle.
		for (let i = 0; i < 20; i += 1) {
			await Promise.resolve();
		}
	};
	return { engine, fireTimers, runs, server, timers };
}

const event = (
	id: string,
	name: string,
	eventName: string
): TriggerSchedule => ({
	enabled: true,
	id,
	name,
	trigger: { event: eventName, kind: "event" },
});

const player = (name: string) => ({
	durationSeconds: null,
	name,
	pingMs: null,
	score: null,
	steamId: null,
	userId: null,
	uuid: null,
});
const snap = (...names: string[]) => ({
	online: names.length,
	players: names.map(player),
	supported: true,
});

describe("power events", () => {
	test("start, stop and crash start the matching schedules", async () => {
		const h = harness([
			event(A, "Hello", "server_started"),
			event(B, "Bye", "server_stopped"),
			event(C, "Crash", "server_crashed"),
		]);
		await h.engine.powerChanged(SERVER, "stopped", "running");
		await h.engine.powerChanged(SERVER, "running", "stopped");
		await h.engine.powerChanged(SERVER, "running", "crashed");
		expect(h.runs).toEqual([
			{
				cause: "When the server starts",
				depth: 0,
				kind: "event",
				scheduleId: A,
			},
			{
				cause: "When the server stops",
				depth: 0,
				kind: "event",
				scheduleId: B,
			},
			{
				cause: "When the server crashes",
				depth: 0,
				kind: "event",
				scheduleId: C,
			},
		]);
	});

	test("no change, no event", async () => {
		const h = harness([event(A, "Hello", "server_started")]);
		await h.engine.powerChanged(SERVER, "running", "running");
		await h.engine.powerChanged(SERVER, "running", "stopping");
		expect(h.runs).toEqual([]);
	});

	test("disabled schedules do not run", async () => {
		const h = harness([
			{ ...event(A, "Hello", "server_started"), enabled: false },
		]);
		await h.engine.powerChanged(SERVER, "stopped", "running");
		expect(h.runs).toEqual([]);
	});
});

describe("asleep servers", () => {
	test("only an awake server that is meant to run fires events", () => {
		expect(eventsMayFire({ desiredState: "running", status: "active" })).toBe(
			true
		);
		for (const status of ["hibernating", "hibernated", "suspended", "waking"]) {
			expect(eventsMayFire({ desiredState: "running", status })).toBe(false);
		}
		expect(
			eventsMayFire({ desiredState: "hibernated", status: "active" })
		).toBe(false);
		expect(eventsMayFire(null)).toBe(false);
	});

	test("the game stopping for sleep starts nothing", async () => {
		const h = harness([event(A, "Bye", "server_stopped")]);
		h.server.current = { desiredState: "hibernated", status: "active" };
		await h.engine.powerChanged(SERVER, "running", "stopped");
		expect(h.runs).toEqual([]);
	});

	test("an after schedule does not run while the server is asleep", async () => {
		const h = harness([
			{
				enabled: true,
				id: B,
				name: "Next",
				trigger: { kind: "after", on: "any", scheduleId: A },
			},
		]);
		h.server.current = { desiredState: "hibernated", status: "hibernated" };
		await h.engine.runFinished({
			depth: 0,
			scheduleId: A,
			serverId: SERVER,
			status: "succeeded",
		});
		expect(h.runs).toEqual([]);
	});

	test("a delayed after run checks again when the delay ends", async () => {
		const h = harness([
			{
				enabled: true,
				id: B,
				name: "Next",
				trigger: { delaySeconds: 60, kind: "after", on: "any", scheduleId: A },
			},
		]);
		await h.engine.runFinished({
			depth: 0,
			scheduleId: A,
			serverId: SERVER,
			status: "succeeded",
		});
		expect(h.runs).toEqual([]);
		expect([...h.timers.values()].map((t) => t.ms)).toEqual([60_000]);
		h.server.current = { desiredState: "hibernated", status: "hibernating" };
		await h.fireTimers();
		expect(h.runs).toEqual([]);
	});
});

describe("player events and debounce", () => {
	test("a join and leave burst gives one run per schedule", async () => {
		const h = harness([
			event(A, "Join", "player_joined"),
			event(B, "Leave", "player_left"),
			event(C, "Empty", "server_empty"),
		]);
		await h.engine.powerChanged(SERVER, "stopped", "running");
		h.engine.playersChanged(SERVER, snap("ann"));
		h.engine.playersChanged(SERVER, snap());
		h.engine.playersChanged(SERVER, snap("ann"));
		h.engine.playersChanged(SERVER, snap("ann", "bob"));
		h.engine.playersChanged(SERVER, snap("ann"));
		expect(h.runs).toEqual([]);
		expect(h.timers.size).toBe(1);
		await h.fireTimers();
		expect(h.runs.map((r) => r.scheduleId).sort()).toEqual([A, B]);
		// Someone is online at the end of the burst: "last player left" stands down.
	});

	test("the last player leaving starts its schedule once", async () => {
		const h = harness([event(C, "Sleep", "server_empty")]);
		await h.engine.powerChanged(SERVER, "stopped", "running");
		h.engine.playersChanged(SERVER, snap("ann", "bob"));
		await h.fireTimers();
		h.engine.playersChanged(SERVER, snap("bob"));
		h.engine.playersChanged(SERVER, snap());
		await h.fireTimers();
		expect(h.runs.map((r) => r.cause)).toEqual(["When the last player leaves"]);
	});

	test("the first player starts its schedule", async () => {
		const h = harness([event(A, "Welcome", "first_player")]);
		await h.engine.powerChanged(SERVER, "stopped", "running");
		h.engine.playersChanged(SERVER, snap("ann"));
		await h.fireTimers();
		expect(h.runs.map((r) => r.cause)).toEqual(["When the first player joins"]);
	});

	test("without a baseline the first list is only remembered", async () => {
		const h = harness([event(A, "Join", "player_joined")]);
		h.engine.playersChanged(SERVER, snap("ann"));
		expect(h.timers.size).toBe(0);
		h.engine.playersChanged(SERVER, snap("ann", "bob"));
		await h.fireTimers();
		expect(h.runs).toHaveLength(1);
	});

	test("a stop drops the waiting player events", async () => {
		const h = harness([event(C, "Empty", "server_empty")]);
		await h.engine.powerChanged(SERVER, "stopped", "running");
		h.engine.playersChanged(SERVER, snap("ann"));
		await h.engine.powerChanged(SERVER, "running", "stopped");
		expect(h.timers.size).toBe(0);
		await h.fireTimers();
		expect(h.runs).toEqual([]);
	});

	test("an unsupported list is ignored", () => {
		const h = harness([event(A, "Join", "player_joined")]);
		h.engine.playersChanged(SERVER, snap());
		h.engine.playersChanged(SERVER, { ...snap("ann"), supported: false });
		expect(h.timers.size).toBe(0);
	});
});

describe("after chains at run time", () => {
	const after = (
		id: string,
		target: string,
		on: string,
		delaySeconds?: number
	) => ({
		enabled: true,
		id,
		name: `S-${id.slice(0, 1)}`,
		trigger: { delaySeconds, kind: "after", on, scheduleId: target },
	});

	test("the end of a run starts its after schedules with depth + 1", async () => {
		const h = harness([
			{ enabled: true, id: A, name: "Nightly backup", trigger: null },
			after(B, A, "success"),
			after(C, A, "failure"),
		]);
		await h.engine.runFinished({
			depth: 0,
			scheduleId: A,
			serverId: SERVER,
			status: "succeeded",
		});
		expect(h.runs).toEqual([
			{
				cause: "After 'Nightly backup' succeeds",
				depth: 1,
				kind: "after",
				scheduleId: B,
			},
		]);
	});

	test("a delay waits before the claim", async () => {
		const h = harness([after(B, A, "any", 120)]);
		await h.engine.runFinished({
			depth: 0,
			scheduleId: A,
			serverId: SERVER,
			status: "failed",
		});
		expect(h.runs).toEqual([]);
		await h.fireTimers();
		expect(h.runs.map((r) => r.scheduleId)).toEqual([B]);
	});

	test(`a chain deeper than ${MAX_AFTER_CHAIN_DEPTH} stops`, async () => {
		const h = harness([after(B, A, "any")]);
		await h.engine.runFinished({
			depth: MAX_AFTER_CHAIN_DEPTH,
			scheduleId: A,
			serverId: SERVER,
			status: "succeeded",
		});
		expect(h.runs).toEqual([]);
	});

	test("a schedule never starts itself", async () => {
		const h = harness([after(A, A, "any")]);
		await h.engine.runFinished({
			depth: 0,
			scheduleId: A,
			serverId: SERVER,
			status: "succeeded",
		});
		expect(h.runs).toEqual([]);
	});

	test("a refused claim (too soon or running) is not retried", async () => {
		const h = harness([event(A, "Hello", "server_started")], {
			claim: () => false,
		});
		await h.engine.powerChanged(SERVER, "stopped", "running");
		await h.engine.powerChanged(SERVER, "stopped", "running");
		expect(h.runs).toHaveLength(2);
		expect(h.timers.size).toBe(0);
	});
});

describe("hooks", () => {
	test("never throw and do nothing without a running scheduler", async () => {
		setScheduleTriggerEngine(null);
		expect(() => noteServerPower(SERVER, "stopped", "running")).not.toThrow();
		expect(() => noteServerPlayers(SERVER, snap("ann"))).not.toThrow();
		const h = harness([event(A, "Hello", "server_started")]);
		setScheduleTriggerEngine(h.engine);
		expect(scheduleTriggerEngine()).toBe(h.engine);
		noteServerPower(SERVER, "stopped", "running");
		for (let i = 0; i < 20; i += 1) {
			await Promise.resolve();
		}
		expect(h.runs.map((r) => r.scheduleId)).toEqual([A]);
		setScheduleTriggerEngine(null);
	});

	test("a stopped engine starts nothing", async () => {
		const h = harness([event(A, "Hello", "server_started")]);
		h.engine.stop();
		await h.engine.powerChanged(SERVER, "stopped", "running");
		expect(h.runs).toEqual([]);
	});
});

describe("once triggers on the clock", () => {
	const now = new Date("2026-11-29T12:00:00Z");

	test("the local date and time is read in the schedule's time zone", () => {
		expect(onceRunAt("2026-12-03T18:00", "UTC", now)?.toISOString()).toBe(
			"2026-12-03T18:00:00.000Z"
		);
		expect(
			onceRunAt("2026-12-03T18:00", "Europe/Berlin", now)?.toISOString()
		).toBe("2026-12-03T17:00:00.000Z");
	});

	test("a passed date has no run", () => {
		expect(onceRunAt("2026-11-01T18:00", "UTC", now)).toBeNull();
	});

	test("triggerNextRun: cron, once, and nothing for event and after", () => {
		const base = { cron: "0 4 * * *", timezone: "UTC" };
		expect(triggerNextRun(base, now)?.toISOString()).toBe(
			"2026-11-30T04:00:00.000Z"
		);
		expect(
			triggerNextRun({ ...base, trigger: { kind: "cron" } }, now)?.toISOString()
		).toBe("2026-11-30T04:00:00.000Z");
		expect(
			triggerNextRun(
				{ ...base, trigger: { at: "2026-12-03T18:00", kind: "once" } },
				now
			)?.toISOString()
		).toBe("2026-12-03T18:00:00.000Z");
		expect(
			triggerNextRun(
				{ ...base, trigger: { event: "server_started", kind: "event" } },
				now
			)
		).toBeNull();
		expect(
			triggerNextRun(
				{ ...base, trigger: { kind: "after", on: "any", scheduleId: A } },
				now
			)
		).toBeNull();
	});
});

describe("checks on save", () => {
	const now = new Date("2026-11-29T12:00:00Z");
	const base = {
		enabled: true,
		name: "Mine",
		now,
		serverId: SERVER,
		timezone: "UTC",
	};

	const refusal = async (promise: Promise<void>) => {
		try {
			await promise;
			return null;
		} catch (error) {
			return error as { message: string; status?: number };
		}
	};

	test("an old client may not change a non-cron schedule", async () => {
		const stored = {
			_id: A,
			trigger: { event: "server_started", kind: "event" },
		};
		const error = await refusal(
			assertTriggerOnSave({ ...base, input: {}, nodes: [], stored })
		);
		expect(error?.message).toContain("Change it in the web panel");
		expect(
			await refusal(
				assertTriggerOnSave({
					...base,
					input: { trigger: stored.trigger },
					nodes: [],
					stored,
				})
			)
		).toBeNull();
		// Cron schedules stay editable for old clients.
		expect(
			await refusal(
				assertTriggerOnSave({
					...base,
					input: {},
					nodes: [],
					stored: { _id: A, trigger: null },
				})
			)
		).toBeNull();
	});

	test("self trigger, loops and long chains are refused", async () => {
		const self = await refusal(
			assertTriggerOnSave({
				...base,
				input: { trigger: { kind: "after", on: "any", scheduleId: A } },
				nodes: [{ id: A, name: "Mine", trigger: null }],
				stored: { _id: A, trigger: null },
			})
		);
		expect(self?.message).toBe("A schedule cannot run after itself");
		const loop = await refusal(
			assertTriggerOnSave({
				...base,
				input: { trigger: { kind: "after", on: "any", scheduleId: B } },
				nodes: [
					{ id: A, name: "Mine", trigger: null },
					{
						id: B,
						name: "Other",
						trigger: { kind: "after", on: "any", scheduleId: A },
					},
				],
				stored: { _id: A, trigger: null },
			})
		);
		expect(loop?.message).toContain("loop");
		const ids = Array.from({ length: MAX_AFTER_CHAIN_DEPTH + 1 }, (_, i) =>
			String(i + 1).repeat(24)
		);
		const nodes = ids.map((id, index) => ({
			id,
			name: `S${index}`,
			trigger:
				index === 0
					? null
					: { kind: "after", on: "any", scheduleId: ids[index - 1] },
		}));
		const tooLong = await refusal(
			assertTriggerOnSave({
				...base,
				input: {
					trigger: { kind: "after", on: "any", scheduleId: ids.at(-1) },
				},
				nodes,
				stored: null,
			})
		);
		expect(tooLong?.message).toContain(`at most ${MAX_AFTER_CHAIN_DEPTH}`);
		expect(NEW_SCHEDULE_ID).toBe("new");
	});

	test("once needs a future date while enabled", async () => {
		const past = await refusal(
			assertTriggerOnSave({
				...base,
				input: { trigger: { at: "2026-11-01T10:00", kind: "once" } },
				nodes: [],
				stored: null,
			})
		);
		expect(past?.message).toBe("Pick a date and time in the future");
		expect(
			await refusal(
				assertTriggerOnSave({
					...base,
					enabled: false,
					input: { trigger: { at: "2026-11-01T10:00", kind: "once" } },
					nodes: [],
					stored: null,
				})
			)
		).toBeNull();
		expect(
			await refusal(
				assertTriggerOnSave({
					...base,
					input: { trigger: { at: "2026-12-03T18:00", kind: "once" } },
					nodes: [],
					stored: null,
				})
			)
		).toBeNull();
	});
});
