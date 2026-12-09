import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";

import { COMPUTE_API_VERSION } from "../src/nodes/azure-resources";
import { AzureVms } from "../src/nodes/azure-vm";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import { JobQueue } from "../src/provisioner/queue";
import { ProvisionerWorker } from "../src/provisioner/worker";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { createGameServer, createUser } from "./helpers/app";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The cost guard and the job queue (PROVISIONER_DRIVER=azure): a job the
 * provider refused is not one the queue tries again. Without this the
 * queue's own retries (30 s, 60 s, ...) would start or recreate a VM by
 * themselves once the guard's tag is cleared, minutes after the request.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob, ServerMember],
});

const world = () => {
	const config = testAzureConfig();
	const arm = new FakeArm(config);
	const queue = new JobQueue();
	const bus = new ServerBus();
	const worker = new ProvisionerWorker({
		bus,
		driver: new AzureDriver({
			agentConnectTimeoutMs: 1000,
			azure: config,
			controlPlaneUrl: "https://api.example.com",
			sshKeys: null,
			startsPaused: false,
			vms: new AzureVms(arm.client(), config),
		}),
		hub: {
			call: () => Promise.resolve({}),
			disconnect: () => undefined,
			isConnected: () => true,
			waitForConnection: () => Promise.resolve(true),
		} as never,
		queue,
		store: new ServerStore(bus, { dnsZone: null }),
	});
	/** Claim and run the next job; false when none is due. */
	const runNext = async () => {
		const job = await queue.claimNext(worker.workerId);
		if (!job) {
			return false;
		}
		await worker.runJob(job as never, new AbortController().signal);
		return true;
	};
	return { arm, queue, runNext };
};

describe("Azure driver jobs and the cost guard", () => {
	itMongo(
		"a deploy refused by the guard fails after one attempt, writes nothing and is never tried again",
		async () => {
			const { arm, queue, runNext } = world();
			const owner = await createUser("guard-deploy");
			const server = await createGameServer(owner.id, { status: "queued" });
			arm.groupTags = { "ryu-guard-state": "stopped" };
			await queue.enqueue(server._id.toString(), "deploy");
			expect(await runNext()).toBe(true);
			const job = await ProvisionJob.findOne({}).lean();
			expect(job).toMatchObject({ attempts: 1, status: "failed" });
			expect(job?.error).toContain("ryu-guard-state=stopped");
			expect(arm.writes()).toEqual([]);
			// The tag is cleared: nothing is queued, so nothing starts by itself.
			arm.groupTags = {};
			expect(await runNext()).toBe(false);
			expect(arm.resources.size).toBe(0);
		}
	);

	itMongo(
		"a wake whose VM was removed outside Alchemy fails after one attempt and recreates nothing",
		async () => {
			const { arm, queue, runNext } = world();
			const owner = await createUser("guard-wake");
			const server = await createGameServer(owner.id, { status: "queued" });
			const serverId = server._id.toString();
			await queue.enqueue(serverId, "deploy");
			expect(await runNext()).toBe(true);
			expect((await GameServer.findById(serverId).lean())?.ipv4).toBe(
				"20.40.60.80"
			);
			// The guard deletes the VM (its NIC, disk and address go with it).
			const path = [...arm.resources.keys()].find((key) => key.endsWith("-vm"));
			await arm.client().call({
				apiVersion: COMPUTE_API_VERSION,
				method: "DELETE",
				path: path as string,
			});
			expect(arm.resources.size).toBe(0);
			arm.calls.length = 0;
			await queue.enqueue(serverId, "wake");
			expect(await runNext()).toBe(true);
			const wake = await ProvisionJob.findOne({ action: "wake" }).lean();
			expect(wake).toMatchObject({ attempts: 1, status: "failed" });
			expect(wake?.error).toContain("no longer exists in Azure");
			expect(arm.writes()).toEqual([]);
			expect(await runNext()).toBe(false);
			expect(arm.resources.size).toBe(0);
		}
	);
});
