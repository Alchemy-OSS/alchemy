import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import {
	inboundState,
	networkUpdateFailed,
	type ServerInbound,
} from "@alchemy/shared/admin-servers";
import type { Permission } from "@alchemy/shared/permissions";

import { AzureVms } from "../src/nodes/azure-vm";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import type { DriverContext } from "../src/provisioner/drivers/types";
import { ProvisionerWorker } from "../src/provisioner/worker";
import {
	assertUnderAdminServersMax,
	insertUnderLimits,
} from "../src/routes/admin-servers";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { FakeArm, nodeNsgAzureConfig } from "./helpers/fake-arm";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * A complimentary server says "closed" only once the cloud's firewall is:
 * while the job waits, runs or has failed it says it is still closing, and
 * the change can be asked for again. Members may close, the owner opens.
 * Then the server limit for creates in two processes at once.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob, ServerMember],
});

/** The Azure driver, whose jobs fail while `down`. */
class FlakyAzure extends AzureDriver {
	down = false;

	override async run(ctx: DriverContext) {
		if (this.down) {
			throw new Error("Azure did not answer");
		}
		return await super.run(ctx);
	}
}

const COMPLIMENTARY = {
	createdAt: new Date(),
	createdBy: "ops@example.test",
	provider: "azure",
	region: "southeastasia",
	size: "Standard_B2als_v2",
} as const;

function world() {
	const config = nodeNsgAzureConfig();
	const arm = new FakeArm(config);
	const t = createTestApp();
	const driver = new FlakyAzure({
		agentConnectTimeoutMs: 1000,
		azure: config,
		controlPlaneUrl: "https://api.example.com",
		sshKeys: null,
		startsPaused: false,
		vms: new AzureVms(arm.client(), config),
	});
	const { bus, queue, store } = t.deps;
	const worker = new ProvisionerWorker({
		bus,
		driver,
		hub: {
			call: () => Promise.resolve({}),
			disconnect: () => undefined,
			isConnected: () => true,
			waitForConnection: () => Promise.resolve(true),
		} as never,
		queue,
		store,
	});
	/** Claim and run the next job, also one that waits for its retry. */
	const runNext = async () => {
		await ProvisionJob.updateMany(
			{ status: "queued" },
			{ $set: { runAfter: new Date(0) } }
		);
		const job = await queue.claimNext(worker.workerId);
		expect(job).not.toBeNull();
		await worker.runJob(job as never, new AbortController().signal);
	};
	const patch = async (user: TestUser, id: string, inbound: ServerInbound) =>
		await t.request(user, "PATCH", `/api/servers/${id}`, { inbound });
	/** What the API tells players' side and the panel about the server. */
	const read = async (user: TestUser, id: string) => {
		const response = await t.request(user, "GET", `/api/servers/${id}`);
		const server = (await response.json()) as Parameters<
			typeof inboundState
		>[0] & { statusMessage: string | null };
		return { failed: networkUpdateFailed(server), state: inboundState(server) };
	};
	const openPorts = () =>
		[...arm.resources.values()]
			.flatMap(
				(resource) =>
					(resource.properties?.securityRules ?? []) as {
						properties: { access: string; direction: string };
					}[]
			)
			.filter(
				({ properties }) =>
					properties.direction === "Inbound" && properties.access === "Allow"
			).length;
	return { driver, openPorts, patch, queue, read, runNext, t };
}

async function deployed(w: ReturnType<typeof world>, inbound?: ServerInbound) {
	const owner = await createUser("ops");
	const server = await createGameServer(owner.id, {
		complimentary: {
			...COMPLIMENTARY,
			...(inbound ? { appliedInbound: inbound, inbound } : {}),
		},
		gameId: "tf2",
		status: "queued",
	});
	const id = server._id.toString();
	await w.queue.enqueue(id, "deploy");
	await w.runNext();
	return { id, owner };
}

describe("a server that closes to players", () => {
	itMongo("is closing until the firewall has it, then closed", async () => {
		const w = world();
		const { id, owner } = await deployed(w);
		expect(w.openPorts()).toBeGreaterThan(0);
		expect((await w.read(owner, id)).state).toBe("open");
		expect((await w.patch(owner, id, "closed")).status).toBe(200);
		expect((await w.read(owner, id)).state).toBe("closing");
		await w.runNext();
		expect(w.openPorts()).toBe(0);
		expect((await w.read(owner, id)).state).toBe("closed");
	});

	itMongo(
		"a failed job never reads as closed, and it can be retried",
		async () => {
			const w = world();
			const { id, owner } = await deployed(w);
			w.driver.down = true;
			await w.patch(owner, id, "closed");
			await ProvisionJob.updateMany({}, { $set: { maxAttempts: 1 } });
			await w.runNext();
			expect(await w.read(owner, id)).toEqual({
				failed: true,
				state: "closing",
			});
			expect(w.openPorts()).toBeGreaterThan(0);
			w.driver.down = false;
			expect((await w.patch(owner, id, "closed")).status).toBe(200);
			await w.runNext();
			expect(await w.read(owner, id)).toEqual({
				failed: false,
				state: "closed",
			});
			expect(w.openPorts()).toBe(0);
			// Closed for sure: asking again queues nothing.
			await w.patch(owner, id, "closed");
			expect(await w.queue.hasQueuedJob(id)).toBe(false);
		}
	);

	itMongo("an opening that failed halfway is no longer closed", async () => {
		const w = world();
		const { id, owner } = await deployed(w, "closed");
		expect((await w.read(owner, id)).state).toBe("closed");
		expect(w.openPorts()).toBe(0);
		await w.patch(owner, id, "open");
		expect((await w.read(owner, id)).state).toBe("opening");
		w.driver.down = true;
		await w.runNext();
		await w.patch(owner, id, "closed");
		expect((await w.read(owner, id)).state).toBe("closing");
		w.driver.down = false;
		await w.runNext();
		expect((await w.read(owner, id)).state).toBe("closed");
	});

	itMongo("members may close it, only the owner opens it", async () => {
		const w = world();
		const { id, owner } = await deployed(w);
		const member = await createUser("member");
		await ServerMember.create({
			invitedBy: owner.id,
			permissions: ["settings"] satisfies Permission[],
			serverId: id,
			userId: member.id,
		});
		expect((await w.patch(member, id, "closed")).status).toBe(200);
		await w.runNext();
		expect((await w.patch(member, id, "open")).status).toBe(403);
		expect((await w.read(member, id)).state).toBe("closed");
		expect((await w.patch(owner, id, "open")).status).toBe(200);
		await w.runNext();
		expect((await w.read(owner, id)).state).toBe("open");
		expect(w.openPorts()).toBeGreaterThan(0);
	});
});

describe("the server limit", () => {
	itMongo("holds when another process creates at the same moment", async () => {
		const owner = await createUser("ops");
		const insert = () =>
			createGameServer(owner.id, { complimentary: { ...COMPLIMENTARY } });
		const limit = (inserted: number) => assertUnderAdminServersMax(1, inserted);
		const raced = insertUnderLimits(limit, async () => {
			// Counted before ours, stored before ours.
			await insert();
			return await insert();
		});
		await expect(raced).rejects.toMatchObject({ code: "admin_servers_max" });
		expect(await GameServer.countDocuments({})).toBe(1);
		// The count after the insert does not count the new server itself.
		await GameServer.deleteMany({});
		await insertUnderLimits(limit, insert);
		expect(await GameServer.countDocuments({})).toBe(1);
	});
});
