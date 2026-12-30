import { describe, expect, test } from "bun:test";
import type { Backup } from "@alchemy/shared/protocol";

import { rotateBackups } from "../src/scheduler/backup-wait";
import { RpcError } from "../src/tunnel/rpc";
import { createGameServer } from "./helpers/app";
import {
	backup,
	type Fake,
	fake,
	run,
	schedulerMongoTest,
} from "./helpers/scheduler-steps-world";

/**
 * The backup step of a schedule: how its end is noticed when an event is
 * lost (#188), and what is removed before a new backup (#185).
 */

const itMongo = schedulerMongoTest();

const STEP = { nameTemplate: "Nightly", type: "backup" } as const;
const DONE = "[1/1] backup: Nightly (3 MiB)";

/** The agent answers a create with "creating", after an event of the same. */
function startsBackup(f: Fake, serverId: string) {
	const publish = (fields: Partial<Backup>) =>
		f.deps.bus.publish(serverId, { backup: backup(fields), type: "backup" });
	f.handlers["backup.create"] = () => {
		publish({ status: "creating" });
		return backup({ status: "creating" });
	};
	return publish;
}

describe("waiting for a scheduled backup", () => {
	itMongo("the agent's list tells the end when the event is lost", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const f = fake();
		startsBackup(f, serverId);
		f.handlers["backup.list"] = () => ({ backups: [backup()] });
		const { lines, outcome } = await run(f, serverId, [STEP]);
		expect(outcome.status).toBe("succeeded");
		expect(lines).toEqual([DONE]);
	});

	itMongo("a failure in the list fails the step with its reason", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const f = fake();
		startsBackup(f, serverId);
		f.handlers["backup.list"] = () => ({
			backups: [backup({ error: "disk full", status: "failed" })],
		});
		const { lines, outcome } = await run(f, serverId, [STEP]);
		expect(outcome.status).toBe("failed");
		expect(lines[0]).toBe(
			'[1/1] backup: failed: Backup "Nightly" failed: disk full'
		);
	});

	itMongo("a list the agent cannot answer does not end the wait", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const f = fake();
		const publish = startsBackup(f, serverId);
		f.handlers["backup.list"] = () => {
			publish({ status: "ready" });
			throw new RpcError("agent_offline", "Agent is not connected");
		};
		const { lines, outcome } = await run(f, serverId, [STEP]);
		expect(outcome.status).toBe("succeeded");
		expect(lines).toEqual([DONE]);
	});

	itMongo("a backup nobody finishes still times out", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const f = fake();
		startsBackup(f, serverId);
		f.handlers["backup.list"] = () => ({
			backups: [backup({ status: "creating" })],
		});
		const { lines, outcome } = await run(f, serverId, [STEP]);
		expect(outcome.status).toBe("failed");
		expect(lines[0]).toBe(
			"[1/1] backup: failed: Timed out waiting for the backup"
		);
	});
});

describe("making room for a scheduled backup", () => {
	const SCHEDULE = "sched-1";

	/** Backups of the schedule; a higher number is newer. */
	const own = (count: number): Backup[] =>
		Array.from({ length: count }, (_, index) =>
			backup({
				createdAt: 1000 + index,
				id: `b-${index}`,
				scheduleId: SCHEDULE,
			})
		);
	const others = (count: number, fields: Partial<Backup> = {}): Backup[] =>
		Array.from({ length: count }, (_, index) =>
			backup({ createdAt: index, id: `other-${index}`, ...fields })
		);

	/** The ids that are removed before a new backup when `keepLast` is 1. */
	async function removedBefore(backups: Backup[]): Promise<unknown[]> {
		const f = fake();
		f.handlers["backup.list"] = () => ({ backups });
		await rotateBackups({ hub: f.deps.hub }, "server", SCHEDULE, 1, {
			onlyWhenFull: true,
		});
		return f.calls
			.filter((call) => call.method === "backup.delete")
			.map((call) => call.params.id);
	}

	test("removes one backup, the oldest, when the server is full", async () => {
		expect(await removedBefore([...own(5), ...others(15)])).toEqual(["b-0"]);
	});

	test("removes nothing while a place is free", async () => {
		expect(await removedBefore([...own(5), ...others(14)])).toEqual([]);
	});

	test("does not count failed backups, which take no place", async () => {
		expect(
			await removedBefore([...own(5), ...others(15, { status: "failed" })])
		).toEqual([]);
	});

	test("never goes below the backups the schedule keeps", async () => {
		expect(await removedBefore([...own(1), ...others(19)])).toEqual([]);
	});
});
