import { describe, expect, spyOn } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import { JobQueue } from "../src/provisioner/queue";
import type { StepDeps } from "../src/scheduler/steps";
import { queueHibernate } from "../src/services/power";
import { RpcError } from "../src/tunnel/rpc";
import { createGameServer } from "./helpers/app";
import {
	backup,
	fake,
	finishJob,
	run,
	schedulerMongoTest,
} from "./helpers/scheduler-steps-world";
import { waitFor } from "./helpers/wait";

/**
 * Issue #283: a step says what really happened. A backup that was made is a
 * success, a sleep that was called off is not, and a wake waits for the
 * sleep that is still queued.
 */

const itMongo = schedulerMongoTest();

const SCHEDULE_ID = "sched-1";
const BACKUP: Extract<ScheduleStep, { type: "backup" }> = {
	keepLast: 1,
	nameTemplate: "Nightly",
	type: "backup",
};
const SAY: ScheduleStep = { command: "say done", type: "command" };

const queuedJob = (serverId: string, action: "hibernate" | "wake") =>
	waitFor(() => ProvisionJob.exists({ action, serverId, status: "queued" }), {
		message: `a queued ${action} job`,
	});

describe("a backup step whose old backups stay", () => {
	/** The agent has the new backup and two older ones of the schedule. */
	const agentWith = (onDelete: () => unknown) => {
		const f = fake();
		f.handlers["backup.create"] = () => backup({ scheduleId: SCHEDULE_ID });
		f.handlers["backup.list"] = () => ({
			backups: [
				backup({ scheduleId: SCHEDULE_ID }),
				backup({ createdAt: 2, id: "b-2", scheduleId: SCHEDULE_ID }),
				backup({ createdAt: 1, id: "b-1", scheduleId: SCHEDULE_ID }),
			],
		});
		f.handlers["backup.delete"] = onDelete;
		return f;
	};

	itMongo("succeeds with a note, and the next step runs", async () => {
		const server = await createGameServer("owner");
		const f = agentWith(() => {
			throw new RpcError("timeout", "too slow");
		});
		const result = await run(f, server._id.toString(), [BACKUP, SAY], {
			id: SCHEDULE_ID,
		});
		expect(result.outcome.status).toBe("succeeded");
		expect(result.lines[0]).toContain("older backups could not be removed");
		expect(f.calls.map((call) => call.method)).toContain("console.command");
	});

	itMongo("does not count one that is gone already", async () => {
		const server = await createGameServer("owner");
		const f = agentWith(() => {
			throw new RpcError("not_found", "no such backup");
		});
		const result = await run(f, server._id.toString(), [BACKUP], {
			id: SCHEDULE_ID,
		});
		expect(result.outcome.status).toBe("succeeded");
		expect(result.lines[0]).toBe("[1/1] backup: Nightly (3 MiB)");
		const deleted = f.calls.filter((call) => call.method === "backup.delete");
		expect(deleted).toHaveLength(2);
	});

	itMongo("offsite: the copy that was made counts", async () => {
		const server = await createGameServer("owner");
		const f = fake({
			offsite: {
				enabled: true,
				rotateSchedule: () => Promise.reject(new Error("bucket unreachable")),
				upload: () => Promise.resolve({}),
			} as unknown as StepDeps["offsite"],
		});
		f.handlers["backup.create"] = () => backup();
		f.handlers["backup.list"] = () => ({ backups: [] });
		const result = await run(
			f,
			server._id.toString(),
			[{ ...BACKUP, offsite: true }],
			{ id: SCHEDULE_ID }
		);
		expect(result.outcome.status).toBe("succeeded");
		expect(result.lines[0]).toContain(
			"copied offsite (older offsite copies could not be removed"
		);
	});
});

describe("sleep and wake steps", () => {
	itMongo("a sleep that was called off fails the step", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const running = run(fake(), serverId, [{ type: "hibernate" }, SAY]);
		await queuedJob(serverId, "hibernate");
		await new JobQueue().cancelQueued(serverId, "Superseded by wake");
		const { lines, outcome } = await running;
		expect(outcome.status).toBe("failed");
		expect(lines[0]).toBe(
			"[1/2] hibernate: failed: hibernate was called off: Superseded by wake"
		);
	});

	itMongo("a newer sleep job takes the place of the first", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const f = fake();
		const running = run(f, serverId, [{ type: "hibernate" }], {
			timings: { jobPollMs: 250 },
		});
		await queuedJob(serverId, "hibernate");
		await queueHibernate(f.deps, server, null);
		await ProvisionJob.updateOne(
			{ serverId, status: "queued" },
			{ $set: { status: "succeeded" } }
		).exec();
		expect((await running).lines).toEqual(["[1/1] hibernate: hibernated"]);
	});

	itMongo("a wake waits for the sleep that is still queued", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const f = fake();
		await queueHibernate(f.deps, server, null);
		const asked = spyOn(f.deps.queue, "hasPendingJob");
		const running = run(f, serverId, [{ type: "wake" }]);
		await waitFor(() => asked.mock.calls.length > 0, {
			message: "the step to wait for the sleep",
		});
		await GameServer.updateOne(
			{ _id: serverId },
			{ $set: { status: "hibernated" } }
		).exec();
		await finishJob(serverId, "hibernate", "succeeded");
		await finishJob(serverId, "wake", "succeeded");
		const { lines, outcome } = await running;
		expect(outcome.status).toBe("succeeded");
		expect(lines).toEqual(["[1/1] wake: server is online"]);
	});
});
