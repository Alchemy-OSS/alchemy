import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { FleetRollout } from "@alchemy/db/models/fleet-rollout.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import {
	stopUnpaidServers,
	UNPAID_START_REASON,
} from "../src/billing/unpaid-plan";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { START_PATHS } from "./helpers/starts-paused-world";
import {
	billedApp,
	paid,
	paidOrder,
	polarState,
	resetPolar,
	startJobsGiven,
	stored,
	type TestApp,
} from "./helpers/unpaid-plan-world";

/**
 * #35: on a platform that bills, no path gives a server of a paid size
 * without a paid checkout. Every HTTP path that starts a game is tried on a
 * server whose checkout was abandoned and on one created before billing was
 * switched on; the worker must never get a start job from either. The MCP
 * server and API keys call the same routes.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, FleetRollout, GameServer, ProvisionJob],
});

beforeEach(resetPolar);

/** A server of the old platform, asleep and already handled by the sweep. */
async function stoppedServer(
	t: TestApp,
	owner: TestUser,
	fields: Record<string, unknown> = {}
): Promise<GameServerDoc> {
	const server = await createGameServer(owner.id, {
		desiredState: "hibernated",
		status: "hibernated",
		...fields,
	});
	await stopUnpaidServers(t.deps);
	return stored(server);
}

/** Paths that act on the one server under test. */
const SERVER_PATHS = START_PATHS.filter(
	({ name }) => !(name.startsWith("create") || name.startsWith("checkout"))
);

describe("every start path of a server nobody pays for", () => {
	for (const path of SERVER_PATHS) {
		itMongo(`abandoned checkout: ${path.name}`, async () => {
			const t = billedApp();
			const owner = await createUser(path.user ?? "owner");
			const server = await createGameServer(owner.id, {
				...path.server,
				billing: { checkoutId: "chk_old", mode: "subscription" },
				desiredState: "running",
				status: "pending_payment",
			});
			await path.request({
				agent: null,
				owner,
				server,
				serverId: server._id.toString(),
				t,
			});
			expect(await startJobsGiven(t)).toEqual([]);
			const after = await stored(server);
			expect(after.status).toBe("pending_payment");
			expect(after.billing.subscriptionId ?? null).toBeNull();
		});

		itMongo(`created before billing was on: ${path.name}`, async () => {
			const t = billedApp();
			const owner = await createUser(path.user ?? "owner");
			const server = await stoppedServer(t, owner, {
				...path.server,
				desiredState: "hibernated",
				status: "hibernated",
			});
			expect(server.status).toBe("suspended");
			await path.request({
				agent: null,
				owner,
				server,
				serverId: server._id.toString(),
				t,
			});
			expect(await startJobsGiven(t)).toEqual([]);
			const after = await stored(server);
			expect(after.desiredState).toBe("hibernated");
			expect(after.suspendedAt).toBeInstanceOf(Date);
		});
	}

	itMongo("create waits for its payment and starts nothing", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const response = await t.request(owner, "POST", "/api/servers", {
			acceptEula: true,
			gameId: "minecraft-java",
			location: "hel1",
			name: "Castle",
			planId: "ember",
		});
		expect(response.status).toBe(201);
		expect(await response.json()).toMatchObject({
			checkoutUrl: "https://polar.test/checkout/chk_new",
			server: { status: "pending_payment" },
		});
		expect(await ProvisionJob.countDocuments({})).toBe(0);
	});
});

describe("the sweep of servers from before billing", () => {
	itMongo(
		"stops a running one, keeps its files and starts it once it is paid",
		async () => {
			const t = billedApp();
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id);
			expect(await stopUnpaidServers(t.deps)).toBe(1);

			const stopped = await stored(server);
			expect(stopped.desiredState).toBe("hibernated");
			expect(stopped.suspendedAt).toBeInstanceOf(Date);
			expect(stopped.billing.mode).toBe("subscription");
			// No deletion date: the owner never agreed to pay for it.
			expect(stopped.billing.unpaidSince ?? null).toBeNull();
			const jobs = await ProvisionJob.find({ serverId: server._id }).lean();
			expect(jobs.map(({ action }) => action)).toEqual(["hibernate"]);
			// A second run finds nothing to do.
			expect(await stopUnpaidServers(t.deps)).toBe(0);

			const checkout = await t.request(
				owner,
				"POST",
				`/api/servers/${server._id.toString()}/checkout`
			);
			expect(checkout.status).toBe(200);
			expect(await checkout.json()).toMatchObject({
				checkoutUrl: "https://polar.test/checkout/chk_new",
			});
			// The open checkout alone starts nothing.
			expect(await startJobsGiven(t)).toEqual([]);

			await t.deps.billing
				.webhookHandlers()
				.onOrderPaid?.(paidOrder(server, "sub_new"));
			const running = await stored(server);
			expect(running.billing.subscriptionId).toBe("sub_new");
			expect(running.suspendedAt).toBeNull();
			expect(running.desiredState).toBe("running");
			expect(await startJobsGiven(t)).toEqual(["wake"]);
		}
	);

	itMongo("finishes one a crash left half done", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			billing: { mode: "subscription" },
		});
		expect(await stopUnpaidServers(t.deps)).toBe(1);
		expect((await stored(server)).suspendedAt).toBeInstanceOf(Date);
	});

	itMongo("stops an hourly server on a monthly platform", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			billing: { mode: "usage", subscriptionId: "sub_hourly" },
		});
		expect(await stopUnpaidServers(t.deps)).toBe(1);
		const stopped = await stored(server);
		expect(stopped.billing.mode).toBe("subscription");
		expect(stopped.billing.subscriptionId).toBeNull();
	});

	itMongo("leaves everything that is paid or free by design", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const main = await createGameServer(
			owner.id,
			paid({ planAddons: { extraServers: 1, serversSubscriptionId: "sub_x" } })
		);
		await createGameServer(owner.id, { extraServerOf: main._id });
		await createGameServer(owner.id, {
			complimentary: {
				createdBy: "ops@example.test",
				memoryMb: 8192,
				provider: "azure",
				region: "eastasia",
				size: "Standard_B2as_v2",
				vcpu: 2,
			},
		});
		await createGameServer(owner.id, {
			trial: { active: true, usedMinutes: 0 },
		});
		await createGameServer(owner.id, { status: "deleted" });
		await createGameServer(owner.id, {
			billing: { mode: "subscription" },
			status: "pending_payment",
		});
		expect(await stopUnpaidServers(t.deps)).toBe(0);
		expect(await GameServer.countDocuments({ suspendedAt: null })).toBe(6);
	});

	itMongo("stops the extra servers of an unpaid main server", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const main = await createGameServer(owner.id, {
			planAddons: { extraMemoryGb: 4, extraServers: 1 },
		});
		const extra = await createGameServer(owner.id, {
			extraServerOf: main._id,
		});
		expect(await stopUnpaidServers(t.deps)).toBe(2);
		const stoppedExtra = await stored(extra);
		expect(stoppedExtra.suspendedAt).toBeInstanceOf(Date);
		expect(stoppedExtra.extraServerOf ?? null).toBeNull();
		const stoppedMain = await stored(main);
		expect(stoppedMain.planAddons?.extraServers).toBe(0);
		expect(stoppedMain.planAddons?.extraMemoryGb).toBe(0);
	});

	itMongo("does nothing while billing is off", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		await createGameServer(owner.id);
		expect(await stopUnpaidServers(t.deps)).toBe(0);
	});
});

describe("the last gate: the queue", () => {
	itMongo("cancels a start job of a server nobody pays for", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		await t.deps.queue.enqueue(server._id.toString(), "wake");
		expect(await startJobsGiven(t)).toEqual([]);
		const job = await ProvisionJob.findOne({ serverId: server._id }).lean();
		expect(job).toMatchObject({
			error: UNPAID_START_REASON,
			status: "canceled",
		});
	});

	itMongo("lets paid servers and unbilled platforms start", async () => {
		const owner = await createUser("owner");
		const billed = billedApp();
		const server = await createGameServer(owner.id, paid());
		await billed.deps.queue.enqueue(server._id.toString(), "wake");
		expect(await startJobsGiven(billed)).toEqual(["wake"]);

		const unbilled = createTestApp();
		const free = await createGameServer(owner.id);
		await unbilled.deps.queue.enqueue(free._id.toString(), "wake");
		expect(await startJobsGiven(unbilled)).toEqual(["wake"]);
	});
});

describe("a bigger plan is paid", () => {
	const changePlan = (t: TestApp, owner: TestUser, server: GameServerDoc) =>
		t.request(owner, "POST", `/api/servers/${server._id.toString()}/plan`, {
			planId: "blaze",
		});

	itMongo("a server nobody pays for keeps its plan (402)", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		expect((await changePlan(t, owner, server)).status).toBe(402);
		expect((await stored(server)).planId).toBe("ember");
		expect(polarState.calls).not.toContain("subscriptions.update");
	});

	itMongo("a plan set to end is resumed before it changes (#212)", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		await GameServer.updateOne(
			{ _id: server._id },
			{
				$set: {
					"billing.endingSubscriptionId": server.billing.subscriptionId,
				},
			}
		).exec();
		const response = await changePlan(t, owner, server);
		expect(response.status).toBe(409);
		expect(await response.text()).toContain("billing portal");
		expect(polarState.calls).not.toContain("subscriptions.update");
		expect((await stored(server)).planId).toBe("ember");
	});

	itMongo("an extra server keeps its main server's plan (409)", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const main = await createGameServer(
			owner.id,
			paid({ planAddons: { extraServers: 1, serversSubscriptionId: "sub_x" } })
		);
		const extra = await createGameServer(owner.id, {
			extraServerOf: main._id,
		});
		expect((await changePlan(t, owner, extra)).status).toBe(409);
		expect((await stored(extra)).planId).toBe("ember");
	});
});
