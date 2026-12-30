import { describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { SCHEDULE_LOG_MAX_CHARS } from "@alchemy/shared/schedules";

import { appendLog } from "../src/scheduler/steps";
import { createGameServer } from "./helpers/app";
import {
	backup,
	fake,
	finishJob,
	run,
	schedulerMongoTest,
} from "./helpers/scheduler-steps-world";

/**
 * v7 M12: `runSteps` (unattended cron code) with a StepDeps fake and tiny
 * timings: backups (wait, rotate, timeout, offsite), hibernate / wake jobs,
 * agent waits and interruption. Asserts the outcome and the run log.
 */

const itMongo = schedulerMongoTest();

describe("v7 M12: scheduler steps", () => {
	itMongo("backup waits for the ready event, then rotates", async () => {
		const server = await createGameServer("owner", { name: "Alpha" });
		const serverId = server._id.toString();
		const f = fake();
		const own = (id: string, createdAt: number) =>
			backup({ createdAt, id, scheduleId: "sched-1" });
		f.handlers["backup.create"] = (params) => {
			expect(params.scheduleId).toBe("sched-1");
			// Ready arrives as a `backup` event after the create answered.
			queueMicrotask(() =>
				f.deps.bus.publish(serverId, {
					backup: backup({ scheduleId: "sched-1" }),
					type: "backup",
				})
			);
			return backup({ scheduleId: "sched-1", status: "creating" });
		};
		f.handlers["backup.list"] = () => ({
			backups: [
				own("b-new", 400),
				own("b-3", 300),
				own("b-2", 200),
				own("b-1", 100),
				backup({ createdAt: 50, id: "manual" }),
			],
		});
		const { lines, outcome } = await run(
			f,
			serverId,
			[{ keepLast: 2, nameTemplate: "Nightly", type: "backup" }],
			{ id: "sched-1" }
		);
		expect(outcome.status).toBe("succeeded");
		const deleted = f.calls
			.filter((call) => call.method === "backup.delete")
			.map((call) => call.params.id);
		expect(deleted).toEqual(["b-2", "b-1"]);
		expect(lines).toEqual([
			"[1/1] backup: Nightly (3 MiB); removed 2 older backups of this schedule",
		]);
	});

	itMongo("a backup that never finishes times out", async () => {
		const server = await createGameServer("owner");
		const f = fake();
		f.handlers["backup.create"] = () => backup({ status: "creating" });
		f.handlers["backup.list"] = () => ({
			backups: [backup({ status: "creating" })],
		});
		const { lines, outcome } = await run(f, server._id.toString(), [
			{ nameTemplate: "Nightly", type: "backup" },
			{ command: "say done", type: "command" },
		]);
		expect(outcome.status).toBe("failed");
		expect(lines).toEqual([
			"[1/2] backup: failed: Timed out waiting for the backup",
			"1 remaining step skipped",
		]);
	});

	itMongo("a failed backup fails the run", async () => {
		const server = await createGameServer("owner");
		const f = fake();
		f.handlers["backup.create"] = () =>
			backup({ error: "disk full", status: "failed" });
		const { lines, outcome } = await run(f, server._id.toString(), [
			{ nameTemplate: "Nightly", type: "backup" },
		]);
		expect(outcome.status).toBe("failed");
		expect(lines[0]).toBe(
			'[1/1] backup: failed: Backup "Nightly" failed: disk full'
		);
	});

	itMongo("hibernate enqueues a job and waits for it", async () => {
		const server = await createGameServer("owner", { status: "active" });
		const serverId = server._id.toString();
		const f = fake();
		const running = run(f, serverId, [{ type: "hibernate" }]);
		await finishJob(serverId, "hibernate", "succeeded");
		const { lines, outcome } = await running;
		expect(outcome.status).toBe("succeeded");
		expect(lines).toEqual(["[1/1] hibernate: hibernated"]);
		const fresh = await GameServer.findById(serverId).lean();
		expect(fresh?.desiredState).toBe("hibernated");
	});

	itMongo("a failed hibernate job fails the step", async () => {
		const server = await createGameServer("owner", { status: "active" });
		const serverId = server._id.toString();
		const running = run(fake(), serverId, [{ type: "hibernate" }]);
		await finishJob(serverId, "hibernate", "failed", "stack exploded");
		const { lines, outcome } = await running;
		expect(outcome.status).toBe("failed");
		expect(lines[0]).toBe(
			"[1/1] hibernate: failed: hibernate failed: stack exploded"
		);
	});

	itMongo("a job that never finishes times out", async () => {
		const server = await createGameServer("owner", { status: "active" });
		const { lines, outcome } = await run(
			fake(),
			server._id.toString(),
			[{ type: "hibernate" }],
			{ timings: { jobWaitMs: 20 } }
		);
		expect(outcome.status).toBe("failed");
		expect(lines[0]).toBe(
			"[1/1] hibernate: failed: Timed out after 0 min waiting for hibernate"
		);
	});

	itMongo("wake enqueues a job, then waits for the agent", async () => {
		const server = await createGameServer("owner", {
			desiredState: "hibernated",
			status: "hibernated",
		});
		const serverId = server._id.toString();
		const f = fake();
		const running = run(f, serverId, [{ type: "wake" }]);
		await finishJob(serverId, "wake", "succeeded");
		const { lines, outcome } = await running;
		expect(outcome.status).toBe("succeeded");
		expect(lines).toEqual(["[1/1] wake: server is online"]);

		const awake = await createGameServer("owner", { status: "active" });
		const again = await run(f, awake._id.toString(), [{ type: "wake" }]);
		expect(again.lines).toEqual(["[1/1] wake: already running"]);
	});

	itMongo("waitForAgent times out", async () => {
		const server = await createGameServer("owner", {
			desiredState: "hibernated",
			status: "hibernated",
		});
		const serverId = server._id.toString();
		const f = fake();
		f.online = false;
		const running = run(f, serverId, [{ type: "wake" }]);
		await finishJob(serverId, "wake", "succeeded");
		const { lines, outcome } = await running;
		expect(outcome.status).toBe("failed");
		expect(lines[0]).toBe(
			"[1/1] wake: failed: The server did not come online in time"
		);
	});

	itMongo("a shutdown in a wait or between steps parks the run", async () => {
		const server = await createGameServer("owner");
		const controller = new AbortController();
		const startedAt = Date.now();
		setTimeout(() => controller.abort(), 20);
		const { lines, outcome } = await run(
			fake(),
			server._id.toString(),
			[
				{ seconds: 60, type: "wait" },
				{ command: "say hi", type: "command" },
			],
			{ signal: controller.signal }
		);
		expect(outcome.parked).toMatchObject({ stepIndex: 0, waiting: true });
		// The wait keeps its end time.
		expect(outcome.parked?.resumeAt.getTime()).toBeGreaterThanOrEqual(
			startedAt + 60_000
		);
		expect(lines).toEqual([]);
		const before = await run(
			fake(),
			server._id.toString(),
			[{ command: "say hi", type: "command" }],
			{ signal: controller.signal }
		);
		expect(before.outcome.parked).toMatchObject({
			stepIndex: 0,
			waiting: false,
		});
		expect(before.lines).toEqual([]);

		// A finished step is not repeated: the run goes on with the next one.
		const during = new AbortController();
		const f = fake();
		f.handlers["console.command"] = () => {
			during.abort();
			return { ok: true };
		};
		const between = await run(
			f,
			server._id.toString(),
			[
				{ command: "say one", type: "command" },
				{ command: "say two", type: "command" },
			],
			{ signal: during.signal }
		);
		expect(between.outcome.parked).toMatchObject({
			stepIndex: 1,
			waiting: false,
		});
		expect(between.lines).toEqual(["[1/2] command: say one"]);
	});

	itMongo("onlyWhenEmpty, power, command and a deleted server", async () => {
		const server = await createGameServer("owner", { status: "active" });
		const serverId = server._id.toString();
		const f = fake();
		f.handlers["players.list"] = () => ({
			fetchedAt: Date.now(),
			max: 20,
			online: 2,
			players: [],
			source: "rcon",
			supported: true,
		});
		const skipped = await run(f, serverId, [{ seconds: 0, type: "wait" }], {
			onlyWhenEmpty: true,
		});
		expect(skipped.outcome.status).toBe("skipped");
		expect(skipped.lines).toEqual(["Skipped: 2 players online"]);

		// Unknown player count while the game is up: never treated as empty.
		f.features.delete("players");
		f.handlers["status.get"] = () => ({ state: "running", stats: null });
		const unknown = await run(f, serverId, [{ seconds: 0, type: "wait" }], {
			onlyWhenEmpty: true,
		});
		expect(unknown.outcome.status).toBe("failed");
		expect(unknown.lines[0]).toBe(
			"Could not check online players: Could not determine online players"
		);

		const power = await run(f, serverId, [
			{ action: "restart", type: "power" },
			{ command: "say hi", type: "command" },
		]);
		expect(power.lines).toEqual([
			"[1/2] power: restart sent",
			"[2/2] command: say hi",
		]);

		f.connected = false;
		const offline = await run(f, serverId, [
			{ command: "say hi", type: "command" },
		]);
		expect(offline.lines[0]).toBe(
			"[1/1] command: failed: Server is not running"
		);

		await GameServer.updateOne(
			{ _id: serverId },
			{ $set: { status: "deleted" } }
		);
		const gone = await run(f, serverId, [{ type: "hibernate" }]);
		expect(gone.lines[0]).toBe(
			"[1/1] hibernate: failed: Server no longer exists"
		);
	});

	itMongo("appendLog keeps the newest lines", () => {
		let log = "";
		for (let i = 0; i < 2000; i += 1) {
			log = appendLog(log, `line ${i} ${"x".repeat(20)}`);
		}
		expect(log.length).toBeLessThanOrEqual(SCHEDULE_LOG_MAX_CHARS);
		expect(log.startsWith("[… earlier lines truncated …]\n")).toBe(true);
		expect(log.endsWith(`line 1999 ${"x".repeat(20)}`)).toBe(true);
		return Promise.resolve();
	});
});
