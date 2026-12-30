import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { GameServerDto } from "@alchemy/shared/api";

import { createGameServer, createUser, type TestUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	paid,
	paidOrder,
	polarState,
	resetPolar,
	stored,
	type TestApp,
} from "./helpers/unpaid-plan-world";

/**
 * Issue #165: a subscription canceled at the end of its period is shown as
 * ending, not renewing, until it is resumed or another one takes over.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer],
});

beforeEach(resetPolar);

const PERIOD_END = new Date("2030-01-01T00:00:00.000Z");

type EventName =
	| "onSubscriptionActive"
	| "onSubscriptionCanceled"
	| "onSubscriptionUncanceled"
	| "onSubscriptionUpdated";

/** Sends one of Polar's subscription events for the server. */
async function send(
	t: TestApp,
	server: GameServerDoc,
	event: EventName,
	fields: Record<string, unknown> = {}
): Promise<void> {
	await t.deps.billing.webhookHandlers()[event]?.({
		data: {
			cancelAtPeriodEnd: false,
			checkoutId: null,
			currentPeriodEnd: PERIOD_END,
			customer: { externalId: server.userId },
			customerId: "cus_1",
			id: "sub_1",
			metadata: { serverId: server._id.toString() },
			productId: "prod_ember",
			status: "active",
			...fields,
		},
	} as never);
}

/** `billing` of the server as the API answers it. */
async function billingOf(
	t: TestApp,
	owner: TestUser,
	server: GameServerDoc
): Promise<GameServerDto["billing"]> {
	const response = await t.request(owner, "GET", `/api/servers/${server._id}`);
	expect(response.status).toBe(200);
	const body = (await response.json()) as GameServerDto;
	return body.billing;
}

async function subscribed() {
	const t = billedApp();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, paid());
	return { owner, server, t };
}

describe("a subscription canceled at the end of its period", () => {
	itMongo("is sent as ending, also after the update event", async () => {
		const { owner, server, t } = await subscribed();
		expect(await billingOf(t, owner, server)).toEqual({
			currentPeriodEnd: PERIOD_END.toISOString(),
			mode: "subscription",
			subscriptionId: "sub_1",
		});

		await send(t, server, "onSubscriptionCanceled", {
			cancelAtPeriodEnd: true,
		});
		expect(await billingOf(t, owner, server)).toEqual({
			cancelAtPeriodEnd: true,
			currentPeriodEnd: PERIOD_END.toISOString(),
			mode: "subscription",
			subscriptionId: "sub_1",
		});

		// Polar reports the same cancellation as an update of an active one.
		await send(t, server, "onSubscriptionUpdated", { cancelAtPeriodEnd: true });
		expect((await billingOf(t, owner, server)).cancelAtPeriodEnd).toBe(true);
	});

	itMongo("renews again once it is resumed", async () => {
		const { owner, server, t } = await subscribed();
		for (const event of [
			"onSubscriptionUncanceled",
			"onSubscriptionUpdated",
			"onSubscriptionActive",
		] as const) {
			await send(t, server, "onSubscriptionCanceled", {
				cancelAtPeriodEnd: true,
			});
			await send(t, server, event);
			expect(await billingOf(t, owner, server)).not.toHaveProperty(
				"cancelAtPeriodEnd"
			);
		}
	});

	itMongo("a late event does not undo the end (#268)", async () => {
		const { owner, server, t } = await subscribed();
		await send(t, server, "onSubscriptionCanceled", {
			cancelAtPeriodEnd: true,
		});
		// Sent before the cancellation, delivered after it.
		polarState.subscription = { cancelAtPeriodEnd: true };
		for (const event of [
			"onSubscriptionUncanceled",
			"onSubscriptionUpdated",
			"onSubscriptionActive",
		] as const) {
			await send(t, server, event);
			expect((await billingOf(t, owner, server)).cancelAtPeriodEnd).toBe(true);
		}
		expect(
			await ActivityLog.countDocuments({ type: "billing.uncanceled" })
		).toBe(0);
	});

	itMongo("a late cancellation does not undo a resume (#268)", async () => {
		const { owner, server, t } = await subscribed();
		polarState.subscription = { cancelAtPeriodEnd: false };
		await send(t, server, "onSubscriptionCanceled", {
			cancelAtPeriodEnd: true,
		});
		expect(await billingOf(t, owner, server)).not.toHaveProperty(
			"cancelAtPeriodEnd"
		);
		expect(await ActivityLog.countDocuments({ type: "billing.canceled" })).toBe(
			0
		);
	});

	itMongo("an unanswered lookup changes nothing and is retried", async () => {
		const { owner, server, t } = await subscribed();
		await send(t, server, "onSubscriptionCanceled", {
			cancelAtPeriodEnd: true,
		});
		polarState.lookupFails = true;
		await expect(send(t, server, "onSubscriptionUncanceled")).rejects.toThrow(
			"polar is down"
		);
		expect((await billingOf(t, owner, server)).cancelAtPeriodEnd).toBe(true);
	});

	itMongo("a new subscription does not inherit the end", async () => {
		const { owner, server, t } = await subscribed();
		await send(t, server, "onSubscriptionCanceled", {
			cancelAtPeriodEnd: true,
		});
		// It ended and was dropped; the owner paid again.
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { "billing.subscriptionId": null } }
		);
		expect(await billingOf(t, owner, server)).not.toHaveProperty(
			"cancelAtPeriodEnd"
		);
		await t.deps.billing
			.webhookHandlers()
			.onOrderPaid?.(paidOrder(server, "sub_2"));
		expect((await stored(server)).billing.subscriptionId).toBe("sub_2");
		expect(await billingOf(t, owner, server)).not.toHaveProperty(
			"cancelAtPeriodEnd"
		);
	});

	itMongo("ending at once is not an end of the period", async () => {
		const { owner, server, t } = await subscribed();
		await send(t, server, "onSubscriptionCanceled");
		expect(await billingOf(t, owner, server)).not.toHaveProperty(
			"cancelAtPeriodEnd"
		);
	});
});
