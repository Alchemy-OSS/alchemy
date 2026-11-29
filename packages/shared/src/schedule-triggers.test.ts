import { describe, expect, test } from "bun:test";
import { z } from "zod";

import {
	afterChainDepth,
	type ChainNode,
	checkAfterChain,
	describeTrigger,
	isTriggerBlindUpdate,
	NEW_SCHEDULE_ID,
	parseStoredTrigger,
	playerTriggerEvents,
	powerTriggerEvent,
	runsOnClock,
	schedulesForOccurrence,
	scheduleTriggerDtoFields,
	settlePlayerEvents,
	triggerSpacingOk,
} from "./schedule-triggers";
import {
	CreateScheduleInputSchema,
	MAX_AFTER_CHAIN_DEPTH,
	MAX_WAIT_SECONDS,
	MIN_SCHEDULE_INTERVAL_MS,
	ScheduleDtoSchema,
	ScheduleTriggerSchema,
	UpdateScheduleInputSchema,
} from "./schedules";

const A = "a".repeat(24);
const B = "b".repeat(24);
const C = "c".repeat(24);

const baseInput = {
	cron: "0 4 * * *",
	name: "Test",
	steps: [{ command: "say hi", type: "command" }],
};

describe("trigger schema", () => {
	test("an old payload without trigger still parses, trigger stays absent", () => {
		const parsed = CreateScheduleInputSchema.parse(baseInput);
		expect(parsed.trigger).toBeUndefined();
		expect(parsed.cron).toBe("0 4 * * *");
		expect(UpdateScheduleInputSchema.parse({ enabled: false }).trigger).toBe(
			undefined
		);
	});

	test("cron kind", () => {
		expect(ScheduleTriggerSchema.parse({ kind: "cron" })).toEqual({
			kind: "cron",
		});
	});

	test("event kind takes each event and refuses unknown ones", () => {
		for (const event of [
			"server_started",
			"server_stopped",
			"server_crashed",
			"player_joined",
			"player_left",
			"server_empty",
			"first_player",
		]) {
			expect(
				ScheduleTriggerSchema.safeParse({ event, kind: "event" }).success
			).toBe(true);
		}
		expect(
			ScheduleTriggerSchema.safeParse({ event: "server_woke", kind: "event" })
				.success
		).toBe(false);
	});

	test("after kind: outcome, object id and delay up to the wait limit", () => {
		expect(
			ScheduleTriggerSchema.safeParse({
				kind: "after",
				on: "success",
				scheduleId: A,
			}).success
		).toBe(true);
		expect(
			ScheduleTriggerSchema.safeParse({
				delaySeconds: MAX_WAIT_SECONDS,
				kind: "after",
				on: "any",
				scheduleId: A,
			}).success
		).toBe(true);
		expect(
			ScheduleTriggerSchema.safeParse({
				delaySeconds: MAX_WAIT_SECONDS + 1,
				kind: "after",
				on: "any",
				scheduleId: A,
			}).success
		).toBe(false);
		expect(
			ScheduleTriggerSchema.safeParse({
				delaySeconds: -1,
				kind: "after",
				on: "any",
				scheduleId: A,
			}).success
		).toBe(false);
		expect(
			ScheduleTriggerSchema.safeParse({
				kind: "after",
				on: "maybe",
				scheduleId: A,
			}).success
		).toBe(false);
		expect(
			ScheduleTriggerSchema.safeParse({
				kind: "after",
				on: "success",
				scheduleId: "not-an-id",
			}).success
		).toBe(false);
	});

	test("once kind takes a real local date and time only", () => {
		expect(
			ScheduleTriggerSchema.safeParse({ at: "2026-12-03T18:00", kind: "once" })
				.success
		).toBe(true);
		for (const at of [
			"2026-02-30T18:00",
			"2026-12-03T24:00",
			"2026-12-03 18:00",
			"2026-12-03T18:00:00Z",
			"",
		]) {
			expect(
				ScheduleTriggerSchema.safeParse({ at, kind: "once" }).success
			).toBe(false);
		}
	});

	test("create input keeps cron required next to a trigger", () => {
		expect(
			CreateScheduleInputSchema.safeParse({
				...baseInput,
				cron: undefined,
				trigger: { event: "server_started", kind: "event" },
			}).success
		).toBe(false);
		expect(
			CreateScheduleInputSchema.parse({
				...baseInput,
				trigger: { event: "server_started", kind: "event" },
			}).trigger
		).toEqual({ event: "server_started", kind: "event" });
	});
});

describe("stored triggers and the DTO", () => {
	test("cron, absent and unreadable triggers read as cron", () => {
		expect(parseStoredTrigger(undefined)).toBeNull();
		expect(parseStoredTrigger(null)).toBeNull();
		expect(parseStoredTrigger({ kind: "cron" })).toBeNull();
		expect(parseStoredTrigger({ kind: "weird" })).toBeNull();
		expect(runsOnClock(null)).toBe(true);
		expect(runsOnClock({ at: "2026-12-03T18:00", kind: "once" })).toBe(true);
		expect(runsOnClock({ event: "server_started", kind: "event" })).toBe(false);
		expect(runsOnClock({ kind: "after", on: "any", scheduleId: A })).toBe(
			false
		);
	});

	test("DTO fields are left out for cron schedules", () => {
		expect(scheduleTriggerDtoFields(null, 0)).toEqual({});
		expect(scheduleTriggerDtoFields({ kind: "cron" }, null)).toEqual({});
		expect(
			scheduleTriggerDtoFields({ event: "server_crashed", kind: "event" }, 3)
		).toEqual({
			trigger: { event: "server_crashed", kind: "event" },
			triggerDropped: 3,
		});
	});
});

describe("old client view", () => {
	const dto = {
		createdAt: "2026-11-01T00:00:00.000Z",
		cron: "0 4 * * *",
		enabled: true,
		id: A,
		lastRun: null,
		name: "On start",
		nextRunAt: null,
		onlyWhenEmpty: false,
		serverId: B,
		steps: [{ command: "say hi", type: "command" }],
		timezone: "UTC",
		trigger: { event: "server_started", kind: "event" },
		triggerDropped: 2,
		updatedAt: "2026-11-01T00:00:00.000Z",
	};

	test("a DTO with a trigger parses with the schema of an old client", () => {
		const {
			trigger: _t,
			triggerDropped: _d,
			...oldShape
		} = ScheduleDtoSchema.shape;
		const OldDtoSchema = z.object(oldShape);
		const parsed = OldDtoSchema.parse(dto);
		expect(parsed.cron).toBe("0 4 * * *");
		expect("trigger" in parsed).toBe(false);
		expect(ScheduleDtoSchema.parse(dto).trigger).toEqual({
			event: "server_started",
			kind: "event",
		});
	});

	test("an update without trigger on a non-cron schedule is refused", () => {
		const stored = { event: "server_started", kind: "event" };
		expect(isTriggerBlindUpdate(stored, { enabled: false })).toBe(true);
		expect(isTriggerBlindUpdate(stored, { cron: "0 5 * * *" })).toBe(true);
		expect(
			isTriggerBlindUpdate(stored, { enabled: false, trigger: stored })
		).toBe(false);
		expect(isTriggerBlindUpdate(null, { enabled: false })).toBe(false);
		expect(isTriggerBlindUpdate({ kind: "cron" }, { cron: "0 5 * * *" })).toBe(
			false
		);
	});
});

describe("spacing", () => {
	const now = new Date("2026-12-03T18:00:00Z");
	const ago = (ms: number) => new Date(now.getTime() - ms);

	test("no last run: may run", () => {
		expect(triggerSpacingOk(null, now)).toBe(true);
	});

	test("counted from the end of the last run", () => {
		expect(
			triggerSpacingOk(
				{
					finishedAt: ago(MIN_SCHEDULE_INTERVAL_MS - 1),
					startedAt: ago(3_600_000),
				},
				now
			)
		).toBe(false);
		expect(
			triggerSpacingOk(
				{
					finishedAt: ago(MIN_SCHEDULE_INTERVAL_MS),
					startedAt: ago(3_600_000),
				},
				now
			)
		).toBe(true);
	});

	test("a run without an end counts from its start", () => {
		expect(
			triggerSpacingOk({ finishedAt: null, startedAt: ago(60_000) }, now)
		).toBe(false);
		expect(
			triggerSpacingOk(
				{ finishedAt: null, startedAt: ago(MIN_SCHEDULE_INTERVAL_MS + 1) },
				now
			)
		).toBe(true);
	});
});

describe("events from the server", () => {
	test("power state changes", () => {
		expect(powerTriggerEvent("stopped", "running")).toBe("server_started");
		expect(powerTriggerEvent("starting", "running")).toBe("server_started");
		expect(powerTriggerEvent(null, "running")).toBe("server_started");
		expect(powerTriggerEvent("running", "running")).toBeNull();
		expect(powerTriggerEvent("running", "crashed")).toBe("server_crashed");
		expect(powerTriggerEvent("crashed", "crashed")).toBeNull();
		expect(powerTriggerEvent("stopping", "stopped")).toBe("server_stopped");
		expect(powerTriggerEvent("running", "stopped")).toBe("server_stopped");
		// After a crash the stop is not a second event.
		expect(powerTriggerEvent("crashed", "stopped")).toBeNull();
		expect(powerTriggerEvent(null, "stopped")).toBeNull();
		expect(powerTriggerEvent("running", "installing")).toBeNull();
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

	test("player joins and leaves", () => {
		expect(playerTriggerEvents(snap(), snap("ann"))).toEqual([
			"player_joined",
			"first_player",
		]);
		expect(playerTriggerEvents(snap("ann"), snap("ann", "bob"))).toEqual([
			"player_joined",
		]);
		expect(playerTriggerEvents(snap("ann", "bob"), snap("ann"))).toEqual([
			"player_left",
		]);
		expect(playerTriggerEvents(snap("ann"), snap())).toEqual([
			"player_left",
			"server_empty",
		]);
		expect(playerTriggerEvents(snap("ann"), snap("bob"))).toEqual([
			"player_joined",
			"player_left",
		]);
		expect(playerTriggerEvents(snap("ann"), snap("ann"))).toEqual([]);
	});

	test("an unsupported snapshot says nothing", () => {
		expect(
			playerTriggerEvents(snap(), { ...snap("ann"), supported: false })
		).toEqual([]);
	});

	test("settling a burst keeps each event once and checks the end state", () => {
		const burst = [
			"player_joined",
			"first_player",
			"player_left",
			"server_empty",
			"player_joined",
			"first_player",
		] as const;
		expect(settlePlayerEvents(burst, 1).sort()).toEqual([
			"first_player",
			"player_joined",
			"player_left",
		]);
		expect(settlePlayerEvents(burst, 0).sort()).toEqual([
			"player_joined",
			"player_left",
			"server_empty",
		]);
	});
});

describe("matching an occurrence to schedules", () => {
	const schedules = [
		{
			enabled: true,
			id: A,
			trigger: { event: "server_started", kind: "event" },
		},
		{
			enabled: false,
			id: B,
			trigger: { event: "server_started", kind: "event" },
		},
		{
			enabled: true,
			id: C,
			trigger: { kind: "after", on: "success", scheduleId: A },
		},
		{ enabled: true, id: "d".repeat(24), trigger: null },
		{
			enabled: true,
			id: "e".repeat(24),
			trigger: { kind: "after", on: "any", scheduleId: A },
		},
		{
			enabled: true,
			id: "f".repeat(24),
			trigger: { kind: "after", on: "failure", scheduleId: A },
		},
	];

	test("events start enabled event schedules only", () => {
		expect(
			schedulesForOccurrence(schedules, {
				event: "server_started",
				kind: "event",
			}).map((s) => s.id)
		).toEqual([A]);
		expect(
			schedulesForOccurrence(schedules, {
				event: "server_crashed",
				kind: "event",
			})
		).toEqual([]);
	});

	test("after: outcome decides, skipped runs start nothing", () => {
		expect(
			schedulesForOccurrence(schedules, {
				kind: "after",
				scheduleId: A,
				status: "succeeded",
			}).map((s) => s.id)
		).toEqual([C, "e".repeat(24)]);
		expect(
			schedulesForOccurrence(schedules, {
				kind: "after",
				scheduleId: A,
				status: "failed",
			}).map((s) => s.id)
		).toEqual(["e".repeat(24), "f".repeat(24)]);
		expect(
			schedulesForOccurrence(schedules, {
				kind: "after",
				scheduleId: A,
				status: "skipped",
			})
		).toEqual([]);
	});

	test("a schedule never starts itself", () => {
		const self = [
			{
				enabled: true,
				id: A,
				trigger: { kind: "after", on: "any", scheduleId: A },
			},
		];
		expect(
			schedulesForOccurrence(self, {
				kind: "after",
				scheduleId: A,
				status: "succeeded",
			})
		).toEqual([]);
	});
});

describe("after chains", () => {
	const after = (scheduleId: string) => ({
		kind: "after",
		on: "success",
		scheduleId,
	});
	const ids = Array.from({ length: 8 }, (_, i) => String(i).repeat(24));
	const chain = (length: number): ChainNode[] =>
		ids.slice(0, length).map((id, index) => ({
			id,
			name: `S${index}`,
			trigger: index === 0 ? null : after(ids[index - 1] as string),
		}));

	test("self trigger is refused", () => {
		expect(
			checkAfterChain([], { id: A, name: "Self", trigger: after(A) })
		).toBe("A schedule cannot run after itself");
	});

	test("unknown target is refused", () => {
		expect(
			checkAfterChain([], {
				id: NEW_SCHEDULE_ID,
				name: "New",
				trigger: after(A),
			})
		).toBe("The schedule to run after was not found on this server");
	});

	test("a loop is refused with the names", () => {
		const nodes: ChainNode[] = [
			{ id: A, name: "Backup", trigger: after(B) },
			{ id: B, name: "Restart", trigger: null },
		];
		expect(
			checkAfterChain(nodes, { id: B, name: "Restart", trigger: after(A) })
		).toBe(
			'These schedules would start each other in a loop: "Restart", then "Backup", then "Restart"'
		);
	});

	test("a longer loop is refused", () => {
		const nodes: ChainNode[] = [
			{ id: A, name: "A", trigger: null },
			{ id: B, name: "B", trigger: after(A) },
			{ id: C, name: "C", trigger: after(B) },
		];
		expect(
			checkAfterChain(nodes, { id: A, name: "A", trigger: after(C) })
		).toContain("loop");
	});

	test(`chains up to ${MAX_AFTER_CHAIN_DEPTH} links pass, longer ones are refused`, () => {
		const ok = chain(MAX_AFTER_CHAIN_DEPTH + 1);
		const last = ok.at(-1) as ChainNode;
		expect(checkAfterChain(ok, last)).toBeNull();
		expect(afterChainDepth(new Map(ok.map((n) => [n.id, n])), last.id)).toBe(
			MAX_AFTER_CHAIN_DEPTH
		);
		const tooLong = chain(MAX_AFTER_CHAIN_DEPTH + 2);
		expect(checkAfterChain(tooLong, tooLong.at(-1) as ChainNode)).toContain(
			`at most ${MAX_AFTER_CHAIN_DEPTH}`
		);
	});

	test("making the root an after schedule may make the chain below too long", () => {
		const nodes = chain(MAX_AFTER_CHAIN_DEPTH + 1);
		nodes.push({ id: "ab".repeat(12), name: "X", trigger: null });
		const root = nodes[0] as ChainNode;
		expect(
			checkAfterChain(nodes, { ...root, trigger: after("ab".repeat(12)) })
		).toContain(`at most ${MAX_AFTER_CHAIN_DEPTH}`);
	});

	test("a link to a deleted schedule does not count", () => {
		const nodes: ChainNode[] = [{ id: B, name: "B", trigger: after(A) }];
		expect(afterChainDepth(new Map(nodes.map((n) => [n.id, n])), B)).toBe(0);
	});

	test("switching to a non-after trigger is always fine", () => {
		const nodes = chain(4);
		expect(
			checkAfterChain(nodes, { ...(nodes[2] as ChainNode), trigger: null })
		).toBeNull();
	});
});

describe("one line for the list", () => {
	const names = (id: string) => (id === A ? "Nightly backup" : null);

	test("cron has no line of its own", () => {
		expect(describeTrigger(null, names)).toBeNull();
		expect(describeTrigger({ kind: "cron" }, names)).toBeNull();
	});

	test("events in plain words", () => {
		expect(
			describeTrigger({ event: "server_started", kind: "event" }, names)
		).toBe("When the server starts");
		expect(
			describeTrigger({ event: "server_empty", kind: "event" }, names)
		).toBe("When the last player leaves");
		expect(
			describeTrigger({ event: "server_crashed", kind: "event" }, names)
		).toBe("When the server crashes");
	});

	test("after", () => {
		expect(
			describeTrigger({ kind: "after", on: "success", scheduleId: A }, names)
		).toBe("After 'Nightly backup' succeeds");
		expect(
			describeTrigger(
				{ delaySeconds: 300, kind: "after", on: "failure", scheduleId: A },
				names
			)
		).toBe("After 'Nightly backup' fails, then wait 5 minutes");
		expect(
			describeTrigger({ kind: "after", on: "any", scheduleId: B }, names)
		).toBe("After a schedule that was deleted");
	});

	test("once", () => {
		expect(
			describeTrigger({ at: "2026-12-03T18:00", kind: "once" }, names, 2026)
		).toBe("Once on 3 Dec at 18:00");
		expect(
			describeTrigger({ at: "2027-01-05T07:30", kind: "once" }, names, 2026)
		).toBe("Once on 5 Jan 2027 at 07:30");
	});
});
