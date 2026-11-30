import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { Backup } from "@alchemy/shared/protocol";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { runSteps, type StepDeps } from "../src/scheduler/steps";
import { ServerStore } from "../src/services/server-store";
import { createGameServer } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Parity gap 5: `runSteps` with backup steps set to "only if something
 * changed": the run log, the run status and that a skip neither creates nor
 * rotates backups (rotation counts real backups only).
 */

const step = (
	fields: Partial<Extract<ScheduleStep, { type: "backup" }>> = {}
): Extract<ScheduleStep, { type: "backup" }> => ({
	keepLast: 3,
	nameTemplate: "Nightly",
	onlyIfChanged: true,
	type: "backup",
	...fields,
});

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
		await GameServer.deleteMany({});
	}
});

const itMongo = mongoTest(() => mongo);

function stepDeps(handlers: Record<string, () => unknown>) {
	const bus = new ServerBus();
	const calls: string[] = [];
	const deps: StepDeps = {
		billing: { canRun: () => true },
		bus,
		hub: {
			call: ((_id: string, method: string) => {
				calls.push(method);
				const handler = handlers[method];
				return Promise.resolve(handler ? handler() : { ok: true });
			}) as StepDeps["hub"]["call"],
			hasFeature: (_id, feature) =>
				["backup-changes", "disk-events", "players"].includes(feature),
			isConnected: () => true,
			waitForConnection: () => Promise.resolve(true),
		},
		queue: new JobQueue(),
		store: new ServerStore(bus, { dnsZone: null }),
	};
	return { calls, deps };
}

async function runOnce(
	deps: StepDeps,
	serverId: string,
	steps: ScheduleStep[]
) {
	const lines: string[] = [];
	const outcome = await runSteps(
		{
			deps,
			log: (line) => lines.push(line),
			signal: new AbortController().signal,
			timings: {
				agentWaitMs: 50,
				backupWaitMs: 60,
				jobPollMs: 5,
				jobWaitMs: 2000,
			},
		},
		{
			id: "sched-1",
			name: "Nightly",
			onlyWhenEmpty: false,
			serverId,
			steps,
			timezone: "UTC",
		}
	);
	return { lines, outcome };
}

const ready = (id: string, createdAt: number): Backup => ({
	createdAt,
	id,
	name: "Nightly",
	scheduleId: "sched-1",
	sizeBytes: 3 * 1024 * 1024,
	status: "ready",
});

describe("backup steps with only if something changed", () => {
	itMongo("a skip creates and rotates nothing", async () => {
		const server = await createGameServer("owner");
		const { calls, deps } = stepDeps({
			"backup.changes": () => ({ changed: false, reason: "no_file_changed" }),
			"backup.list": () => ({ backups: [ready("b-1", 100)] }),
		});
		const { lines, outcome } = await runOnce(deps, server._id.toString(), [
			step({ keepLast: 1 }),
		]);
		expect(outcome.status).toBe("skipped");
		expect(lines).toEqual([
			"[1/1] backup: Skipped: nothing changed (no file changed since the last backup)",
		]);
		expect(calls).toEqual(["backup.changes"]);
	});

	itMongo("other steps still run and the run succeeds", async () => {
		const server = await createGameServer("owner");
		const { deps } = stepDeps({
			"backup.changes": () => ({ changed: false, reason: "only_game_saves" }),
		});
		const { lines, outcome } = await runOnce(deps, server._id.toString(), [
			{ command: "say Backup check", type: "command" },
			step(),
		]);
		expect(outcome.status).toBe("succeeded");
		expect(lines[1]).toBe(
			"[2/2] backup: Skipped: nothing changed (nobody played since the last backup)"
		);
	});

	itMongo("a change backs up and rotates as usual", async () => {
		const server = await createGameServer("owner");
		const { calls, deps } = stepDeps({
			"backup.changes": () => ({ changed: true, reason: "owner_changes" }),
			"backup.create": () => ready("b-3", 300),
			"backup.list": () => ({
				backups: [ready("b-3", 300), ready("b-2", 200), ready("b-1", 100)],
			}),
		});
		const { lines, outcome } = await runOnce(deps, server._id.toString(), [
			step({ keepLast: 2 }),
		]);
		expect(outcome.status).toBe("succeeded");
		expect(lines).toEqual([
			"[1/1] backup: Nightly (3 MiB); checked for changes: files or the world were changed from the panel or SFTP; removed 1 older backup of this schedule",
		]);
		expect(calls.filter((method) => method === "backup.delete")).toHaveLength(
			1
		);
	});
});
