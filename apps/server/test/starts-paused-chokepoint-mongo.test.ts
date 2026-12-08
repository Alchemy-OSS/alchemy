import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { FleetRollout } from "@alchemy/db/models/fleet-rollout.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import { ApiHttpError } from "../src/lib/errors";
import { createJobQueue } from "../src/provisioner/held-starts";
import { createServerAiTools } from "../src/routes/ai-tools";
import { handleClientFrame } from "../src/routes/socket-command";
import { createGameServer } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { fake, run } from "./helpers/scheduler-steps-world";
import {
	type PathContext,
	REFUSED_BODY,
	seedPath,
	snapshot,
} from "./helpers/starts-paused-world";
import { waitFor } from "./helpers/wait";

/**
 * B3 of the pause switch for starts, away from the HTTP routes: the tunnel
 * choke point (no start RPC reaches an agent whatever calls it), the
 * agent's own connect hook, schedules, the console socket and the AI
 * assistant's power tool.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, FleetRollout, GameServer, ProvisionJob],
});

const PAUSE_TEXT = REFUSED_BODY.error.message;

/** The error of `promise`, which must be the 503 `starts_paused`. */
async function refusal(promise: Promise<unknown>): Promise<void> {
	const error = await promise.then(
		() => null,
		(caught: unknown) => caught
	);
	expect(error).toBeInstanceOf(ApiHttpError);
	expect(error).toMatchObject({
		code: REFUSED_BODY.error.code,
		message: PAUSE_TEXT,
		status: 503,
	});
}

/** A runtime config the tunnel accepts (`config.apply`). */
const CONFIG: GameRuntimeConfig = {
	autoStart: true,
	container: { capAdd: ["CHOWN"], pidsLimit: 2048 },
	cpuLimit: 2,
	dataMountPath: "/data",
	env: {},
	fileOwner: "1000:1000",
	gameId: "minecraft-java",
	image: "itzg/minecraft-server",
	memoryLimitMb: 2048,
	ports: [],
	query: "none",
	startedPattern: "Done",
	stopCommand: "stop",
};

const running = {
	agent: "running",
	server: { powerState: "running" },
} as const;
const stopped = {
	agent: "stopped",
	server: { powerState: "stopped" },
} as const;

describe("starts paused: the tunnel sends no RPC that starts a game", () => {
	for (const method of [
		"power.start",
		"power.restart",
		"game.reinstall",
	] as const) {
		itMongo(`${method} is refused and never sent`, async () => {
			const ctx = await seedPath(stopped, true);
			await refusal(ctx.t.deps.hub.call(ctx.serverId, method, {}));
			expect(ctx.agent?.calls).toEqual([]);
		});
	}

	itMongo(
		"a restore or a config with restart is refused while the game is up",
		async () => {
			const ctx = await seedPath(running, true);
			const { hub } = ctx.t.deps;
			await refusal(hub.call(ctx.serverId, "backup.restore", { id: "bk_1" }));
			await refusal(
				hub.call(ctx.serverId, "config.apply", {
					config: CONFIG,
					restart: true,
				})
			);
			// Only the question about the game's state went out, twice.
			expect(ctx.agent?.calls.map((call) => call.method)).toEqual([
				"status.get",
				"status.get",
			]);
		}
	);

	itMongo(
		"the same two go through when the game is down, and what stops a game always does",
		async () => {
			const ctx = await seedPath(stopped, true);
			const { hub } = ctx.t.deps;
			await hub.call(ctx.serverId, "backup.restore", { id: "bk_1" });
			await hub.call(ctx.serverId, "config.apply", {
				config: CONFIG,
				restart: true,
			});
			await hub.call(ctx.serverId, "config.apply", {
				config: CONFIG,
				restart: false,
			});
			await hub.call(ctx.serverId, "power.stop", {});
			await hub.call(ctx.serverId, "power.kill", {});
			expect(ctx.agent?.calls.map((call) => call.method)).toEqual([
				"status.get",
				"backup.restore",
				"status.get",
				"config.apply",
				"config.apply",
				"power.stop",
				"power.kill",
			]);
		}
	);

	itMongo("switch off: every one of them is sent as before", async () => {
		const ctx = await seedPath(running, false);
		const { hub } = ctx.t.deps;
		await hub.call(ctx.serverId, "power.restart", {});
		await hub.call(ctx.serverId, "game.reinstall", {});
		await hub.call(ctx.serverId, "backup.restore", { id: "bk_1" });
		await hub.call(ctx.serverId, "config.apply", {
			config: CONFIG,
			restart: true,
		});
		await hub.call(ctx.serverId, "power.start", {});
		expect(ctx.agent?.calls.map((call) => call.method)).toEqual([
			"power.restart",
			"game.reinstall",
			"backup.restore",
			"config.apply",
			"power.start",
		]);
	});
});

describe("an agent that connects", () => {
	const waking = { server: { powerState: null, status: "waking" } } as const;
	/** RPCs the control plane sent, the ones right after the hello included. */
	const rpcs = (ctx: PathContext) =>
		(ctx.agent?.frames ?? [])
			.filter((frame) => frame.type === "rpc")
			.map((frame) => frame.method);

	itMongo(
		"paused: a game left stopped after a wake is not started",
		async () => {
			const ctx = await seedPath({ agent: "stopped", ...waking }, true);
			// The ready hook sends the start before the console seed (next
			// test), so once the seed is seen the start was decided.
			await waitFor(() => rpcs(ctx).includes("console.history"));
			expect(rpcs(ctx)).not.toContain("power.start");
		}
	);

	itMongo("switch off: it is started, before the console seed", async () => {
		const ctx = await seedPath({ agent: "stopped", ...waking }, false);
		await waitFor(() => rpcs(ctx).includes("console.history"), {
			message: "console.history after the wake",
		});
		const sent = rpcs(ctx);
		expect(sent.indexOf("power.start")).toBeGreaterThan(-1);
		expect(sent.indexOf("power.start")).toBeLessThan(
			sent.indexOf("console.history")
		);
	});

	itMongo("paused: a running game stays up (nothing stops it)", async () => {
		const ctx = await seedPath(running, true);
		// The console seed is the last RPC the ready hook sends.
		await waitFor(() => rpcs(ctx).includes("console.history"));
		for (const method of ["power.stop", "power.kill", "power.restart"]) {
			expect(rpcs(ctx)).not.toContain(method);
		}
		const stored = await GameServer.findById(ctx.serverId).lean();
		expect(stored).toMatchObject({ desiredState: "running", status: "active" });
		expect(await ProvisionJob.countDocuments()).toBe(0);
	});
});

describe("starts paused: schedules", () => {
	const pausedSteps = () => {
		const f = fake();
		f.deps.queue = createJobQueue({ startsPaused: true }, f.deps.store);
		return f;
	};
	const starts: [string, ScheduleStep, Record<string, unknown>][] = [
		["power start", { action: "start", type: "power" }, {}],
		["power restart", { action: "restart", type: "power" }, {}],
		[
			"wake",
			{ type: "wake" },
			{ desiredState: "hibernated", status: "hibernated" },
		],
	];

	for (const [name, step, fields] of starts) {
		itMongo(`a ${name} step skips the run with the pause text`, async () => {
			const server = await createGameServer("owner", fields);
			const f = pausedSteps();
			const before = await snapshot();
			const { lines, outcome } = await run(f, server._id.toString(), [
				step,
				{ command: "say hi", type: "command" },
			]);
			expect(outcome.status).toBe("skipped");
			expect(lines).toEqual([
				`[1/2] ${step.type}: skipped: ${PAUSE_TEXT}`,
				"1 remaining step skipped",
			]);
			expect(f.calls).toEqual([]);
			expect(await snapshot()).toEqual(before);
		});
	}

	itMongo("stop and hibernate steps still run", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const f = pausedSteps();
		const power = await run(f, serverId, [{ action: "stop", type: "power" }]);
		expect(power.outcome.status).toBe("succeeded");
		expect(f.calls.map((call) => call.method)).toEqual(["power.stop"]);
		const sleeping = run(f, serverId, [{ type: "hibernate" }]);
		const job = await waitFor(() =>
			ProvisionJob.findOne({ action: "hibernate", serverId })
		);
		expect(await f.deps.queue.claimNext("worker-1")).toMatchObject({
			action: "hibernate",
		});
		await ProvisionJob.updateOne(
			{ _id: job._id },
			{ $set: { finishedAt: new Date(), status: "succeeded" } }
		);
		expect((await sleeping).outcome.status).toBe("succeeded");
	});
});

describe("starts paused: the console socket and the assistant", () => {
	const frame = (action: string) => JSON.stringify({ action, type: "power" });

	itMongo("a power frame of the socket answers the pause text", async () => {
		const ctx = await seedPath(stopped, true);
		const caller = {
			keyId: null,
			scope: null,
			sessionId: null,
			user: ctx.owner,
		} as never;
		const allowed = () => Promise.resolve(true);
		const { deps } = ctx.t;
		for (const action of ["start", "restart"]) {
			expect(
				await handleClientFrame(
					deps,
					ctx.serverId,
					caller,
					frame(action),
					allowed
				)
			).toBe(PAUSE_TEXT);
		}
		expect(ctx.agent?.calls).toEqual([]);
		expect(
			await handleClientFrame(
				deps,
				ctx.serverId,
				caller,
				frame("stop"),
				allowed
			)
		).toBeNull();
		expect(ctx.agent?.calls.map((call) => call.method)).toEqual(["power.stop"]);
	});

	itMongo(
		"the assistant's power tool refuses start and restart, not stop",
		async () => {
			const ctx = await seedPath(running, true);
			const tools = createServerAiTools(ctx.t.deps, {
				server: ctx.server,
				serverId: ctx.serverId,
				userId: ctx.owner.id,
			});
			const power = (action: string) =>
				Promise.resolve(
					tools.power.execute?.(
						{ action } as never,
						{ messages: [], toolCallId: "call-1" } as never
					)
				);
			await refusal(power("start"));
			await refusal(power("restart"));
			expect(ctx.agent?.calls).toEqual([]);
			expect(await power("stop")).toEqual({ ok: true });
			expect(ctx.agent?.calls.map((call) => call.method)).toEqual([
				"power.stop",
			]);
		}
	);
});

describe("starts paused: a server kept down can be put to sleep for good", () => {
	itMongo("hibernate of an asleep server calls off its held wake", async () => {
		const ctx = await seedPath(
			{
				agent: null,
				server: {
					desiredState: "running",
					status: "hibernated",
					statusMessage: PAUSE_TEXT,
				},
			},
			true
		);
		await ctx.t.deps.queue.enqueue(ctx.serverId, "wake");
		const response = await ctx.t.request(
			ctx.owner,
			"POST",
			`/api/servers/${ctx.serverId}/hibernate`
		);
		expect(response.status).toBe(200);
		const stored = await GameServer.findById(ctx.serverId).lean();
		expect(stored).toMatchObject({
			desiredState: "hibernated",
			status: "hibernated",
			statusMessage: null,
		});
		const jobs = await ProvisionJob.find({ serverId: ctx.serverId }).lean();
		expect(jobs.map((job) => `${job.action}:${job.status}`)).toEqual([
			"wake:canceled",
		]);
	});
});
