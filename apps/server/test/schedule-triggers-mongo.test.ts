import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";
import { MIN_SCHEDULE_INTERVAL_MS } from "@alchemy/shared/schedules";

import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { Scheduler } from "../src/scheduler/scheduler";
import type { StepDeps } from "../src/scheduler/steps";
import { ServerStore } from "../src/services/server-store";
import { createGameServer } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Batch 2 schedule triggers against MongoDB: the atomic claim of a
 * triggered run (no double runs, spacing, dropped events counted), once
 * schedules switching themselves off, the tick leaving event schedules
 * alone, and "after" chains through the real scheduler.
 */

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	if (mongo) {
		await Promise.all([
			GameServer.deleteMany({}),
			Schedule.deleteMany({}),
			ActivityLog.deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

function makeDeps(calls: string[]): StepDeps {
	const bus = new ServerBus();
	const store = new ServerStore(bus, { dnsZone: null });
	const hub: StepDeps["hub"] = {
		call: ((_serverId: string, method: string, params: unknown) => {
			calls.push(
				method === "console.command"
					? String((params as { command: string }).command)
					: method
			);
			return Promise.resolve({ ok: true });
		}) as StepDeps["hub"]["call"],
		hasFeature: () => true,
		isConnected: () => true,
		waitForConnection: () => Promise.resolve(true),
	};
	return {
		billing: { canRun: () => true },
		bus,
		hub,
		queue: new JobQueue(),
		store,
	};
}

function createSchedule(serverId: string, fields: Record<string, unknown>) {
	return Schedule.create({
		cron: "0 4 * * *",
		enabled: true,
		name: "Triggered",
		nextRunAt: null,
		serverId,
		steps: [{ command: "say hi", type: "command" }],
		timezone: "UTC",
		userId: "owner",
		...fields,
	});
}

const ON_START = { event: "server_started", kind: "event" };

describe("triggered runs", () => {
	itMongo("two claims of one event start one run (replicas)", async () => {
		const calls: string[] = [];
		const server = await createGameServer("owner");
		const schedule = await createSchedule(server._id.toString(), {
			trigger: ON_START,
		});
		const a = new Scheduler(makeDeps(calls), { instanceId: "a" });
		const b = new Scheduler(makeDeps(calls), { instanceId: "b" });
		const input = {
			cause: "When the server starts",
			depth: 0,
			kind: "event" as const,
			scheduleId: schedule._id.toString(),
		};
		const results = await Promise.all([
			a.runTriggered(input),
			b.runTriggered(input),
		]);
		await Promise.all([a.drain(), b.drain()]);
		expect(results.filter(Boolean)).toHaveLength(1);
		expect(calls.filter((c) => c === "say hi")).toHaveLength(1);
		const done = await Schedule.findById(schedule._id).exec();
		expect(done?.lastRun?.status).toBe("succeeded");
		expect(done?.lastRun?.trigger).toBe("schedule");
		expect(done?.lastRun?.log).toBe(
			"Started: When the server starts\n[1/1] command: say hi"
		);
		// The loser counted one dropped event.
		expect(done?.triggerDropped).toBe(1);
	});

	itMongo(
		"an event inside the spacing window is dropped and counted",
		async () => {
			const calls: string[] = [];
			const server = await createGameServer("owner");
			const finishedAt = new Date(
				Date.now() - MIN_SCHEDULE_INTERVAL_MS + 60_000
			);
			const schedule = await createSchedule(server._id.toString(), {
				lastRun: {
					finishedAt,
					log: "",
					startedAt: finishedAt,
					status: "succeeded",
					trigger: "schedule",
				},
				trigger: ON_START,
			});
			const scheduler = new Scheduler(makeDeps(calls), { instanceId: "x" });
			const input = {
				cause: "When the server starts",
				depth: 0,
				kind: "event" as const,
				scheduleId: schedule._id.toString(),
			};
			expect(await scheduler.runTriggered(input)).toBe(false);
			expect(await scheduler.runTriggered(input)).toBe(false);
			const doc = await Schedule.findById(schedule._id).exec();
			expect(doc?.triggerDropped).toBe(2);
			expect(calls).toEqual([]);
		}
	);

	itMongo("the claim checks the trigger kind and enabled", async () => {
		const server = await createGameServer("owner");
		const cron = await createSchedule(server._id.toString(), { trigger: null });
		const off = await createSchedule(server._id.toString(), {
			enabled: false,
			trigger: ON_START,
		});
		const scheduler = new Scheduler(makeDeps([]), { instanceId: "x" });
		for (const doc of [cron, off]) {
			expect(
				await scheduler.runTriggered({
					cause: "x",
					depth: 0,
					kind: "event",
					scheduleId: doc._id.toString(),
				})
			).toBe(false);
		}
		const offDoc = await Schedule.findById(off._id).exec();
		expect(offDoc?.triggerDropped).toBe(0);
	});

	itMongo("the creator rule applies to triggered runs too", async () => {
		const calls: string[] = [];
		const server = await createGameServer("owner");
		const schedule = await createSchedule(server._id.toString(), {
			trigger: ON_START,
			userId: "someone-without-access",
		});
		const scheduler = new Scheduler(makeDeps(calls), { instanceId: "x" });
		await scheduler.runTriggered({
			cause: "When the server starts",
			depth: 0,
			kind: "event",
			scheduleId: schedule._id.toString(),
		});
		await scheduler.drain();
		const doc = await Schedule.findById(schedule._id).exec();
		expect(doc?.lastRun?.status).toBe("skipped");
		expect(doc?.lastRun?.reason).toBe("creator_lost_permission");
		expect(doc?.enabled).toBe(false);
		expect(calls).toEqual([]);
	});
});

describe("the clock", () => {
	itMongo("the tick never claims event or after schedules", async () => {
		const server = await createGameServer("owner");
		await createSchedule(server._id.toString(), {
			nextRunAt: new Date(Date.now() - 60_000),
			trigger: ON_START,
		});
		const scheduler = new Scheduler(makeDeps([]), { instanceId: "x" });
		expect(await scheduler.tick()).toBe(0);
	});

	itMongo("once runs and switches itself off, keeping the log", async () => {
		const calls: string[] = [];
		const server = await createGameServer("owner");
		// A once schedule is due only after its date has passed, so the stored
		// date lies in the past here too (a future one would be the next run).
		const schedule = await createSchedule(server._id.toString(), {
			nextRunAt: new Date(Date.now() - 60_000),
			trigger: { at: "2026-11-03T18:00", kind: "once" },
		});
		const scheduler = new Scheduler(makeDeps(calls), { instanceId: "x" });
		expect(await scheduler.tick()).toBe(1);
		await scheduler.drain();
		const doc = await Schedule.findById(schedule._id).exec();
		expect(doc?.enabled).toBe(false);
		expect(doc?.nextRunAt).toBeNull();
		expect(doc?.lastRun?.status).toBe("succeeded");
		expect(doc?.lastRun?.log).toContain("[1/1] command: say hi");
		expect(await scheduler.tick()).toBe(0);
	});
});

describe("after chains", () => {
	itMongo(
		"the end of a run starts the schedule set to run after it",
		async () => {
			const calls: string[] = [];
			const server = await createGameServer("owner");
			const parent = await createSchedule(server._id.toString(), {
				name: "Nightly backup",
				nextRunAt: new Date(Date.now() - 60_000),
				steps: [{ command: "first", type: "command" }],
			});
			await createSchedule(server._id.toString(), {
				name: "Then",
				steps: [{ command: "second", type: "command" }],
				trigger: {
					kind: "after",
					on: "success",
					scheduleId: parent._id.toString(),
				},
			});
			const scheduler = new Scheduler(makeDeps(calls), {
				instanceId: "x",
				tickMs: 3_600_000,
			});
			scheduler.start();
			try {
				for (let i = 0; i < 100 && !calls.includes("second"); i += 1) {
					await scheduler.drain();
					await new Promise((resolve) => setTimeout(resolve, 20));
				}
				await scheduler.drain();
				expect(calls.filter((c) => c === "first" || c === "second")).toEqual([
					"first",
					"second",
				]);
				const child = await Schedule.findOne({ name: "Then" }).exec();
				expect(child?.lastRun?.log).toContain(
					"Started: After 'Nightly backup' succeeds"
				);
			} finally {
				await scheduler.stop();
			}
		}
	);
});
