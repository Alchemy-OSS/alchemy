import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { FleetRollout } from "@alchemy/db/models/fleet-rollout.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { ADOPTED_SERVER_CODE } from "../src/lib/adopted";
import { migrateRconPasswords } from "../src/migrations/rcon-passwords";
import { recoverDriverServers } from "../src/provisioner/recover";
import { sendRetiredPlanNotices } from "../src/services/maintenance";
import { queueHibernate, queueWake } from "../src/services/power";
import { checkValueEvictions } from "../src/services/value-evictions";
import type { TunnelHub } from "../src/tunnel/hub";
import {
	adoptedAndOrdinary,
	createAdoptedServer,
	idOf,
	storedServer,
} from "./helpers/adopted";
import { createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #55: the jobs that change servers by themselves skip an adopted one
 * (updates, moves, restarts, sleep). Every case runs the job on two servers
 * that differ only in `adopted`. The money jobs are in
 * `adopted-billing-jobs-mongo.test.ts`, the queue itself, idle sleep and
 * machine checks in `adopted-guards-mongo.test.ts`.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, FleetRollout, GameServer, PlatformLock, ProvisionJob],
});

const jobsOf = (server: GameServerDoc) =>
	ProvisionJob.countDocuments({ serverId: server._id }).exec();

describe("automatic jobs skip adopted servers", () => {
	itMongo("an agent rollout never redeploys one", async () => {
		const t = createTestApp({ config: { agentBuildId: "new-build" } });
		const owner = await createUser("owner");
		const { adopted, ordinary } = await adoptedAndOrdinary(owner.id);
		const planned = async (serverIds?: string[]) => {
			const rollout = await t.deps.fleet.redeploy(
				{ dryRun: true, selector: { serverIds } },
				"ops@example.test"
			);
			return rollout.batches.reduce((sum, batch) => sum + batch.servers, 0);
		};
		expect(await planned()).toBe(1);
		expect(await planned([idOf(ordinary)])).toBe(1);
		// Not even when an operator names it.
		expect(await planned([idOf(adopted)])).toBe(0);
	});

	itMongo("the Spot eviction check never reads or moves one", async () => {
		const owner = await createUser("owner");
		const { ordinary } = await adoptedAndOrdinary(owner.id, {
			capacityTier: "value",
			location: "southeastasia",
			planId: "spark",
			valueCapacity: {
				evictedAt: null,
				evictions: 0,
				size: "Standard_D2als_v6",
				source: "azure-spot",
			},
		});
		const read: string[] = [];
		const enqueued: string[] = [];
		const result = await checkValueEvictions({
			queue: {
				enqueue: (serverId: string) => {
					enqueued.push(serverId);
					return Promise.resolve({} as never);
				},
				hasPendingJob: () => Promise.resolve(false),
			},
			valueCapacity: { record: () => Promise.resolve() },
			vms: {
				powerState: (spec) => {
					read.push(spec.id);
					return Promise.resolve("deallocated");
				},
			},
		});
		expect(result).toEqual({ evicted: 1 });
		expect(read).toEqual([idOf(ordinary)]);
		expect(enqueued).toEqual([idOf(ordinary)]);
	});

	itMongo("an API restart respawns no agent for one", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
			agentTokenHash: "token-hash",
		});
		const respawned: string[] = [];
		const count = await recoverDriverServers({
			driver: {
				recover: async (servers, tokenFor) => {
					for (const server of servers) {
						respawned.push(server._id.toString());
						await tokenFor(server);
					}
				},
			},
			queue: t.deps.queue,
			store: t.deps.store,
		});
		expect(count).toBe(1);
		expect(respawned).toEqual([idOf(ordinary)]);
		// The agent on the adopted machine keeps the token it signs in with.
		expect((await storedServer(adopted)).agentTokenHash).toBe("token-hash");
		expect((await storedServer(ordinary)).agentTokenHash).not.toBe(
			"token-hash"
		);
	});

	itMongo("the RCON password migration never restarts one", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
			gameId: "tf2",
			powerState: "running",
			variables: { SRCDS_RCONPW: "changeme" },
		});
		const called: string[] = [];
		const hub = {
			call: (serverId: string) => {
				called.push(serverId);
				return Promise.resolve({ ok: true });
			},
			isConnected: () => true,
		} as unknown as Pick<TunnelHub, "call" | "isConnected">;
		const result = await migrateRconPasswords({
			hub,
			secret: "s".repeat(32),
			store: t.deps.store,
		});
		expect(result).toEqual({ applied: 1, updated: 1 });
		expect(called).toEqual([idOf(ordinary)]);
		const stored = await GameServer.findById(adopted._id).exec();
		expect(stored?.variables.get("SRCDS_RCONPW")).toBe("changeme");
		expect(stored?.configApplyPending).toBe(false);
	});

	itMongo("a sleep or wake step of a schedule is refused", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const refused = { code: ADOPTED_SERVER_CODE, status: 409 };
		const running = await createAdoptedServer(owner.id);
		await expect(queueHibernate(t.deps, running, null)).rejects.toMatchObject(
			refused
		);
		const asleep = await createAdoptedServer(owner.id, {
			desiredState: "hibernated",
			status: "hibernated",
		});
		await expect(queueWake(t.deps, asleep, null)).rejects.toMatchObject(
			refused
		);
		expect((await storedServer(running)).desiredState).toBe("running");
		expect(await jobsOf(running)).toBe(0);
		expect(await jobsOf(asleep)).toBe(0);
	});

	itMongo("its owner gets no notice about a retired plan", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
			planId: "titan",
		});
		expect(await sendRetiredPlanNotices(t.deps)).toBe(1);
		expect(await ActivityLog.countDocuments({ serverId: adopted._id })).toBe(0);
		expect(await ActivityLog.countDocuments({ serverId: ordinary._id })).toBe(
			1
		);
	});
});
