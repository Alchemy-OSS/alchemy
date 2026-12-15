import { describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { FleetRollout } from "@alchemy/db/models/fleet-rollout.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import { Types } from "mongoose";

import { agentRuntimeConfig } from "../src/lib/starts-paused";
import { CLAIM_SCAN_LIMIT } from "../src/provisioner/claim-scan";
import { createJobQueue } from "../src/provisioner/held-starts";
import { JobQueue, NETWORK_JOB_DROPPED_REASON } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import {
	networkRedeployMayStart,
	queueNetworkRedeploy,
} from "../src/services/network";
import { ServerStore } from "../src/services/server-store";
import { createGameServer } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { seedPath } from "./helpers/starts-paused-world";

/**
 * Security's gaps in the pause switch for starts (8 Dec): G1, the agents
 * are told (welcome and `config.apply` carry `startsPaused` and
 * `autoStart: false`); G2, a network redeploy never brings a VM up while
 * paused; G5, held jobs never hide a runnable one from the queue scan.
 * The agent's side of G1 is apps/agent/test/starts-paused.test.ts; the
 * token taken at boot is in starts-paused-queue-mongo.test.ts.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, FleetRollout, GameServer, ProvisionJob],
});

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

const world = (startsPaused: boolean) => {
	const store = new ServerStore(new ServerBus(), { dnsZone: null });
	return { queue: createJobQueue({ startsPaused }, store), store };
};

const jobsOf = async (serverId: string) =>
	(await ProvisionJob.find({ serverId }).sort({ createdAt: 1, _id: 1 }).lean()).map(
		(job) => `${job.action}:${job.scope ?? "full"}:${job.status}`
	);

describe("G1: agents are told that starts are paused", () => {
	test("agentRuntimeConfig: paused adds the flag and turns autostart off", () => {
		expect(agentRuntimeConfig({ startsPaused: true }, CONFIG)).toEqual({
			...CONFIG,
			autoStart: false,
			startsPaused: true,
		});
		expect(agentRuntimeConfig({ startsPaused: false }, CONFIG)).toBe(CONFIG);
	});

	const welcomeConfig = (frames: Record<string, unknown>[]) =>
		frames.find((frame) => frame.type === "welcome")?.config as
			| GameRuntimeConfig
			| undefined;

	itMongo("paused: the welcome says so, with autoStart false", async () => {
		const ctx = await seedPath({ agent: "running" }, true);
		const config = welcomeConfig(ctx.agent?.frames ?? []);
		expect(config).toMatchObject({ autoStart: false, startsPaused: true });
	});

	itMongo("switch off: the welcome carries no pause", async () => {
		const ctx = await seedPath({ agent: "running" }, false);
		const config = welcomeConfig(ctx.agent?.frames ?? []);
		expect(config?.startsPaused).toBeUndefined();
		expect(config?.autoStart).toBe(true);
	});

	itMongo("paused: a config.apply is sent paused", async () => {
		const ctx = await seedPath({ agent: "stopped" }, true);
		await ctx.t.deps.hub.call(ctx.serverId, "config.apply", {
			config: CONFIG,
			restart: false,
		});
		const sent = ctx.agent?.calls.find((call) => call.method === "config.apply")
			?.params as { config: GameRuntimeConfig } | undefined;
		expect(sent?.config).toMatchObject({
			autoStart: false,
			startsPaused: true,
		});
	});
});

describe("G2: a network redeploy never brings a VM up while paused", () => {
	test("which servers a network redeploy could start", () => {
		const may = (status: string, desiredState = "running") =>
			networkRedeployMayStart({
				desiredState,
				status,
			} as Parameters<typeof networkRedeployMayStart>[0]);
		expect(may("error")).toBe(true);
		expect(may("unreachable")).toBe(true);
		expect(may("provisioning")).toBe(true);
		expect(may("active")).toBe(false);
		expect(may("hibernated")).toBe(false);
		expect(may("error", "hibernated")).toBe(false);
	});

	itMongo(
		"paused: not queued for a server in error that is meant to run",
		async () => {
			const server = await createGameServer("owner", { status: "error" });
			const serverId = server._id.toString();
			expect(await queueNetworkRedeploy(world(true), server, "ports")).toBe(
				false
			);
			expect(await jobsOf(serverId)).toEqual([]);
			// Switch off: queued as before.
			expect(await queueNetworkRedeploy(world(false), server, "ports")).toBe(
				true
			);
			expect(await jobsOf(serverId)).toEqual(["redeploy:network:queued"]);
		}
	);

	itMongo("paused: queued for an active or an asleep server", async () => {
		const active = await createGameServer("owner");
		const asleep = await createGameServer("owner", {
			desiredState: "hibernated",
			status: "hibernated",
		});
		for (const server of [active, asleep]) {
			expect(await queueNetworkRedeploy(world(true), server, "ports")).toBe(
				true
			);
			expect(await jobsOf(server._id.toString())).toEqual([
				"redeploy:network:queued",
			]);
		}
	});

	itMongo(
		"paused: one queued before the pause is dropped when claimed, unless the VM is up",
		async () => {
			const broken = await createGameServer("owner", { status: "error" });
			const active = await createGameServer("owner");
			const before = world(false).queue;
			await before.enqueue(broken._id.toString(), "redeploy", {
				scope: "network",
			});
			await before.enqueue(active._id.toString(), "redeploy", {
				scope: "network",
			});
			const { queue } = world(true);
			const outcomes = new Map<string, boolean>();
			for (let i = 0; i < 2; i += 1) {
				const job = await queue.claimNext("worker-1");
				expect(job).not.toBeNull();
				if (job) {
					outcomes.set(job.serverId.toString(), await queue.holdBack(job));
				}
			}
			expect(outcomes.get(broken._id.toString())).toBe(true);
			expect(outcomes.get(active._id.toString())).toBe(false);
			const dropped = await ProvisionJob.findOne({
				serverId: broken._id,
			}).lean();
			expect(dropped).toMatchObject({
				error: NETWORK_JOB_DROPPED_REASON,
				status: "canceled",
			});
		}
	);
});

describe("G5: held jobs never hide a runnable one from the queue scan", () => {
	itMongo(
		`paused: a hibernate behind ${CLAIM_SCAN_LIMIT} older held wakes is claimed`,
		async () => {
			const old = new Date(Date.now() - 60 * 60_000);
			await ProvisionJob.collection.insertMany(
				Array.from({ length: CLAIM_SCAN_LIMIT }, () => ({
					action: "wake",
					attempts: 0,
					createdAt: old,
					maxAttempts: 3,
					priority: 0,
					runAfter: old,
					scope: null,
					serverId: new Types.ObjectId(),
					status: "queued",
					updatedAt: old,
				}))
			);
			const server = await createGameServer("owner");
			const paused = world(true).queue;
			await paused.enqueue(server._id.toString(), "hibernate");
			const claimed = await paused.claimNext("worker-1");
			expect(claimed).toMatchObject({ action: "hibernate", status: "running" });
			expect(claimed?.serverId.toString()).toBe(server._id.toString());
			// The held wakes are still there, untouched.
			expect(
				await ProvisionJob.countDocuments({ action: "wake", status: "queued" })
			).toBe(CLAIM_SCAN_LIMIT);
		}
	);

	itMongo(
		"the jobs behind a held head keep waiting with it across scans",
		async () => {
			const [held, other] = await Promise.all([
				createGameServer("owner"),
				createGameServer("owner"),
			]);
			// A scan of two jobs: the held server's two jobs fill it.
			const queue = new JobQueue({ scanLimit: 2, startsPaused: true });
			await queue.enqueue(held._id.toString(), "wake");
			await queue.enqueue(held._id.toString(), "hibernate");
			await queue.enqueue(other._id.toString(), "hibernate");
			const claimed = await queue.claimNext("worker-1");
			expect(claimed?.serverId.toString()).toBe(other._id.toString());
			expect(await queue.claimNext("worker-1")).toBeNull();
			expect(await jobsOf(held._id.toString())).toEqual([
				"wake:full:queued",
				"hibernate:full:queued",
			]);
		}
	);
});
