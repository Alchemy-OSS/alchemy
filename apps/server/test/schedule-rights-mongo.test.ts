import { describe, expect, spyOn } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { Permission } from "@alchemy/shared/permissions";

import { Scheduler } from "../src/scheduler/scheduler";
import { disableSchedulesOnRevoke } from "../src/services/schedule-access";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	addMember,
	addSchedule,
	type ScheduleWorld,
	scheduleWorld,
} from "./helpers/schedule-world";
import { waitFor } from "./helpers/wait";

/**
 * Whose permissions a schedule uses: a run stops once its user lost them,
 * "Run now" uses the person who pressed it, edited steps belong to the
 * editor, and nobody starts another schedule through an "after" link
 * without the permissions for it.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, Schedule, ServerMember],
});

const TWO_STEPS = [
	{ command: "say one", type: "command" },
	{ command: "say two", type: "command" },
];

/** A server with its owner and one member. */
async function people(permissions: Permission[]) {
	const owner = await createUser("owner");
	const member = await createUser("member");
	const server = await createGameServer(owner.id);
	const serverId = server._id.toString();
	await addMember(serverId, owner.id, member.id, permissions);
	return { member, owner, serverId };
}

describe("a run stops when its user loses the permissions", () => {
	itMongo("before the next step", async () => {
		const { member, owner, serverId } = await people([
			"schedules",
			"console.write",
		]);
		// The owner removes the member while the first step runs.
		const world: ScheduleWorld = scheduleWorld(async () => {
			await ServerMember.deleteMany({ userId: member.id });
			await disableSchedulesOnRevoke(world.deps, {
				access: null,
				actorId: owner.id,
				serverId,
				userId: member.id,
			});
			const running = await Schedule.findOne().lean();
			expect(running?.enabled).toBe(false);
			expect(running?.lastRun?.status).toBe("running");
		});
		await addSchedule(serverId, member.id, { steps: TWO_STEPS });
		const scheduler = new Scheduler(world.deps, { instanceId: "a" });
		expect(await scheduler.tick()).toBe(1);
		await scheduler.drain();
		expect(world.calls).toEqual(["say one"]);
		const doc = await Schedule.findOne().lean();
		expect(doc?.enabled).toBe(false);
		expect(doc?.lockedBy).toBeNull();
		expect(doc?.lastRun?.status).toBe("skipped");
		expect(doc?.lastRun?.reason).toBe("creator_lost_permission");
		expect(doc?.lastRun?.log).toBe(
			"[1/2] command: say one\nStopped and disabled: member no longer has the permissions this schedule needs"
		);
	});

	itMongo("during a long wait", async () => {
		const { member, serverId } = await people(["schedules", "console.write"]);
		const world = scheduleWorld();
		await addSchedule(serverId, member.id, {
			steps: [
				{ seconds: 3600, type: "wait" },
				{ command: "say late", type: "command" },
			],
		});
		const scheduler = new Scheduler(world.deps, {
			instanceId: "a",
			timings: { rightsCheckMs: 10 },
		});
		const checks = spyOn(ServerMember, "findOne");
		await scheduler.tick();
		// The first check is before the run, the second one is in the wait.
		await waitFor(() => checks.mock.calls.length > 1, {
			message: "a check during the wait",
		});
		checks.mockRestore();
		await ServerMember.deleteMany({ userId: member.id });
		await scheduler.drain();
		expect(world.calls).toEqual([]);
		const doc = await Schedule.findOne().lean();
		expect(doc?.enabled).toBe(false);
		expect(doc?.lastRun?.reason).toBe("creator_lost_permission");
		expect(doc?.lastRun?.log).toStartWith("Stopped and disabled");
	});

	itMongo("a manual run of a removed member only ends itself", async () => {
		const { member, owner, serverId } = await people([
			"schedules",
			"console.write",
		]);
		const world = scheduleWorld(() =>
			ServerMember.deleteMany({ userId: member.id })
		);
		const schedule = await addSchedule(serverId, owner.id, {
			steps: TWO_STEPS,
		});
		const scheduler = new Scheduler(world.deps, { instanceId: "a" });
		await scheduler.runNow(schedule._id.toString(), member.id);
		await scheduler.drain();
		expect(world.calls).toEqual(["say one"]);
		const doc = await Schedule.findOne().lean();
		expect(doc?.enabled).toBe(true);
		expect(doc?.userId).toBe(owner.id);
		expect(doc?.lastRun?.status).toBe("skipped");
		expect(doc?.lastRun?.reason ?? null).toBeNull();
	});
});

describe("run now", () => {
	itMongo("the owner can run a schedule whose creator left", async () => {
		const { member, owner, serverId } = await people(["schedules"]);
		await ServerMember.deleteMany({ userId: member.id });
		const world = scheduleWorld();
		const schedule = await addSchedule(serverId, member.id);
		const scheduler = new Scheduler(world.deps, { instanceId: "a" });
		await scheduler.runNow(schedule._id.toString(), owner.id);
		await scheduler.drain();
		expect(world.calls).toEqual(["say hi"]);
		const doc = await Schedule.findOne().lean();
		expect(doc?.lastRun?.status).toBe("succeeded");
		expect(doc?.enabled).toBe(true);
		expect(doc?.userId).toBe(member.id);
	});
});

describe("editing a schedule", () => {
	itMongo("changed steps make the editor the creator", async () => {
		const { member, owner, serverId } = await people([
			"schedules",
			"console.write",
		]);
		const t = createTestApp();
		const schedule = await addSchedule(serverId, owner.id);
		const path = `/api/servers/${serverId}/schedules/${schedule._id}`;
		const steps = [{ command: "say hi", type: "command" }];
		// The panel sends the steps on every save.
		const renamed = await t.request(member, "PATCH", path, {
			cron: "0 5 * * *",
			name: "Renamed",
			steps,
		});
		expect(renamed.status).toBe(200);
		expect((await Schedule.findOne().lean())?.userId).toBe(owner.id);
		const edited = await t.request(member, "PATCH", path, {
			steps: [{ command: "op member", type: "command" }],
		});
		expect(edited.status).toBe(200);
		expect((await Schedule.findOne().lean())?.userId).toBe(member.id);
	});

	itMongo("a chain needs the permissions of every follower", async () => {
		const { member, owner, serverId } = await people([
			"schedules",
			"console.write",
		]);
		const t = createTestApp();
		const first = await addSchedule(serverId, owner.id, {
			nextRunAt: new Date(Date.now() + 3_600_000),
		});
		await addSchedule(serverId, owner.id, {
			name: "Evening restart",
			nextRunAt: null,
			steps: [{ action: "restart", type: "power" }],
			trigger: { kind: "after", on: "any", scheduleId: first._id.toString() },
		});
		const path = `/api/servers/${serverId}/schedules/${first._id}`;
		const refused = [
			await t.request(member, "POST", `${path}/run`),
			await t.request(member, "PATCH", path, { cron: "0 5 * * *" }),
			await t.request(member, "PATCH", path, {
				steps: [{ command: "say new", type: "command" }],
			}),
		];
		for (const response of refused) {
			expect(response.status).toBe(403);
			expect(await response.text()).toContain("Evening restart");
		}
		const renamed = await t.request(member, "PATCH", path, {
			cron: "0 4 * * *",
			name: "Renamed",
			steps: [{ command: "say hi", type: "command" }],
			trigger: { kind: "cron" },
		});
		expect(renamed.status).toBe(200);
		const paused = await t.request(member, "PATCH", path, { enabled: false });
		expect(paused.status).toBe(200);
		const resumed = await t.request(member, "PATCH", path, { enabled: true });
		expect(resumed.status).toBe(403);
		const run = await t.request(owner, "POST", `${path}/run`);
		expect(run.status).toBe(200);
		await t.deps.scheduler.drain();
	});

	itMongo("a broken link does not block a rename or a pause", async () => {
		const { owner, serverId } = await people([]);
		const t = createTestApp();
		const trigger = { kind: "after", on: "any", scheduleId: "a".repeat(24) };
		const schedule = await addSchedule(serverId, owner.id, {
			nextRunAt: null,
			trigger,
		});
		const path = `/api/servers/${serverId}/schedules/${schedule._id}`;
		for (const body of [
			{ name: "Renamed", trigger },
			{ enabled: false, trigger },
			{ name: "Renamed while off", trigger },
		]) {
			const saved = await t.request(owner, "PATCH", path, body);
			expect(saved.status).toBe(200);
		}
		const on = await t.request(owner, "PATCH", path, {
			enabled: true,
			trigger,
		});
		expect(on.status).toBe(400);
		expect(await on.text()).toContain("was not found on this server");
	});
});
