import { beforeEach, describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	PERIOD_START,
	paid,
	paidOrder,
	polarState,
	resetPolar,
	startJobsGiven,
	stored,
} from "./helpers/unpaid-plan-world";

/** #35: a refunded plan stops its server, and the owner can pay again. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob],
});

beforeEach(resetPolar);

describe("a refunded plan payment", () => {
	const refunded = (fields: Record<string, unknown> = {}) =>
		({
			data: {
				createdAt: PERIOD_START,
				status: "refunded",
				subscription: { currentPeriodStart: PERIOD_START },
				subscriptionId: "sub_1",
				...fields,
			},
		}) as never;

	const refund = async (fields?: Record<string, unknown>) => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		await t.deps.billing.webhookHandlers().onOrderRefunded?.(refunded(fields));
		return stored(server);
	};

	itMongo("ends the subscription and suspends the server", async () => {
		const server = await refund();
		expect(polarState.calls).toContain("subscriptions.revoke");
		expect(server.suspendedAt).toBeInstanceOf(Date);
		expect(server.desiredState).toBe("hibernated");
	});

	itMongo("suspends when the subscription has ended already", async () => {
		polarState.revokeFails = true;
		polarState.subscriptionStatus = "canceled";
		expect((await refund()).suspendedAt).toBeInstanceOf(Date);
	});

	itMongo("asks Polar to send it again when ending it fails", async () => {
		polarState.revokeFails = true;
		await expect(refund()).rejects.toThrow("already canceled");
	});

	itMongo("a part refund or an earlier period changes nothing", async () => {
		const part = await refund({ status: "partially_refunded" });
		expect(part.suspendedAt ?? null).toBeNull();
		await Promise.all([
			GameServer.deleteMany({}),
			GameServer.db.collection("user").deleteMany({}),
		]);
		const earlier = await refund({
			createdAt: new Date("2029-11-01T00:00:00.000Z"),
		});
		expect(earlier.suspendedAt ?? null).toBeNull();
		expect(polarState.calls).toEqual([]);
	});
});

describe("paying again for a suspended server", () => {
	const suspended = () =>
		paid({
			desiredState: "hibernated",
			status: "suspended",
			suspendedAt: new Date(),
		});

	itMongo("an ended subscription gives way to a new checkout", async () => {
		polarState.subscriptionStatus = "canceled";
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, suspended());
		const response = await t.request(
			owner,
			"POST",
			`/api/servers/${server._id.toString()}/checkout`
		);
		expect(response.status).toBe(200);
		polarState.subscriptionStatus = "active";
		await t.deps.billing
			.webhookHandlers()
			.onOrderPaid?.(paidOrder(server, "sub_2"));
		expect((await stored(server)).billing.subscriptionId).toBe("sub_2");
		expect(await startJobsGiven(t)).toEqual(["wake"]);
	});

	itMongo("an open failed payment is settled, not bought twice", async () => {
		polarState.subscriptionStatus = "past_due";
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, suspended());
		const response = await t.request(
			owner,
			"POST",
			`/api/servers/${server._id.toString()}/checkout`
		);
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			error: { code: "payment_failed" },
		});
		expect(polarState.calls).not.toContain("checkouts.create");
	});
});
