import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { addSchedule } from "./helpers/schedule-world";

/**
 * Issues #282 and #285: a save that does not change the timing keeps a run
 * that is due, and one that does plans the next run again.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, Schedule],
});

/** One schedule, and `save` as the editor of the panel sends it. */
async function world(fields: Record<string, unknown> = {}) {
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id);
	const serverId = server._id.toString();
	const schedule = await addSchedule(serverId, owner.id, fields);
	const t = createTestApp();
	const path = `/api/servers/${serverId}/schedules/${schedule._id}`;
	const save = (changes: Record<string, unknown>) =>
		t.request(owner, "PATCH", path, {
			cron: schedule.cron,
			name: schedule.name,
			steps: [{ command: "say hi", type: "command" }],
			timezone: schedule.timezone,
			trigger: { kind: "cron" },
			...changes,
		});
	const stored = () => Schedule.findById(schedule._id).lean().exec();
	const nextRun = async () => (await stored())?.nextRunAt?.getTime();
	return { due: schedule.nextRunAt?.getTime() ?? 0, nextRun, save, stored };
}

describe("editing a schedule", () => {
	itMongo("a rename keeps the run that is due", async () => {
		const { due, save, stored } = await world();
		expect((await save({ name: "Renamed" })).status).toBe(200);
		const doc = await stored();
		expect(doc?.name).toBe("Renamed");
		expect(doc?.nextRunAt?.getTime()).toBe(due);
	});

	itMongo("a rename keeps a one-time run that is due", async () => {
		const trigger = { at: "2020-01-02T10:00", kind: "once" };
		const { due, nextRun, save } = await world({ trigger });
		expect((await save({ name: "Renamed", trigger })).status).toBe(200);
		expect(await nextRun()).toBe(due);
		const moved = await save({
			trigger: { at: "2020-01-03T10:00", kind: "once" },
		});
		expect(moved.status).toBe(400);
		expect(await moved.text()).toContain("Pick a date and time in the future");
	});

	itMongo("a new time plans the next run again", async () => {
		const { nextRun, save, stored } = await world();
		expect((await save({ cron: "0 5 * * *" })).status).toBe(200);
		expect(await nextRun()).toBeGreaterThan(Date.now());
		expect((await save({ cron: "0 5 * * *", enabled: false })).status).toBe(
			200
		);
		expect((await stored())?.nextRunAt).toBeNull();
	});

	itMongo("a stored time that is too often blocks no rename", async () => {
		const { save } = await world({ cron: "*/7 * * * *" });
		expect((await save({ name: "Renamed" })).status).toBe(200);
		const refused = await save({ cron: "*/8 * * * *" });
		expect(refused.status).toBe(400);
		expect(await refused.text()).toContain("at most every 5 minutes");
	});

	itMongo("switching on again ends the reason it was paused for", async () => {
		const { nextRun, save, stored } = await world({
			enabled: false,
			lastRun: {
				finishedAt: new Date(),
				log: "Disabled",
				reason: "creator_lost_permission",
				startedAt: new Date(),
				status: "skipped",
				trigger: "schedule",
			},
			nextRunAt: null,
		});
		expect((await save({ name: "Renamed" })).status).toBe(200);
		expect((await stored())?.lastRun?.reason).toBe("creator_lost_permission");
		const on = await save({ enabled: true });
		expect(on.status).toBe(200);
		expect(await on.text()).not.toContain("creator_lost_permission");
		const doc = await stored();
		expect(doc?.lastRun?.reason ?? null).toBeNull();
		expect(doc?.lastRun?.status).toBe("skipped");
		expect(await nextRun()).toBeGreaterThan(Date.now());
	});
});
