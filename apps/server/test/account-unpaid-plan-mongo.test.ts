import { beforeEach, describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";

import { UNPAID_ACCOUNT_MESSAGE } from "../src/billing/account-unpaid";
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
 * Security review (#17): a monthly plan whose payment failed flags the
 * owner's account, so deleting the suspended server does not open the way
 * to a new paid server or checkout. Paying the invoice clears it.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob, UnpaidInvoice],
});

beforeEach(resetPolar);

const CREATE = {
	acceptEula: true,
	gameId: "minecraft-java",
	location: "hel1",
	name: "Castle",
	planId: "ember",
} as const;

const pastDue = () =>
	({
		data: { id: "sub_1", metadata: {}, status: "past_due" },
	}) as never;

async function failedPlan() {
	polarState.subscriptionStatus = "past_due";
	const t = billedApp();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, paid());
	await t.deps.billing.webhookHandlers().onSubscriptionUpdated?.(pastDue());
	return { owner, server, t };
}

const create = (t: TestApp, user: TestUser) =>
	t.request(user, "POST", "/api/servers", CREATE);

describe("an unpaid plan invoice", () => {
	itMongo("flags the account and suspends the server", async () => {
		const { owner, server } = await failedPlan();
		expect((await stored(server)).suspendedAt).toBeInstanceOf(Date);
		const rows = await UnpaidInvoice.find({}).lean().exec();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.userId).toBe(owner.id);
		expect(rows[0]?.paidAt ?? null).toBeNull();
	});

	itMongo(
		"refuses a new paid server after the old one is deleted",
		async () => {
			const { owner, server, t } = await failedPlan();
			await GameServer.updateOne(
				{ _id: server._id },
				{ $set: { status: "deleted" } }
			).exec();
			const response = await create(t, owner);
			expect(response.status).toBe(402);
			expect(await response.json()).toMatchObject({
				error: { code: "payment_required", message: UNPAID_ACCOUNT_MESSAGE },
			});
			expect(await GameServer.countDocuments({ name: "Castle" })).toBe(0);
			expect(polarState.calls).not.toContain("checkouts.create");
		}
	);

	itMongo("paying the invoice lets the owner create again", async () => {
		const { owner, server, t } = await failedPlan();
		expect((await create(t, owner)).status).toBe(402);
		polarState.subscriptionStatus = "active";
		await t.deps.billing
			.webhookHandlers()
			.onOrderPaid?.(paidOrder(server, "sub_1"));
		expect(await UnpaidInvoice.countDocuments({ paidAt: null })).toBe(0);
		expect((await create(t, owner)).status).toBe(201);
		expect(polarState.calls).toContain("checkouts.create");
	});

	itMongo("leaves other accounts alone", async () => {
		const { t } = await failedPlan();
		const other = await createUser("other");
		expect((await create(t, other)).status).toBe(201);
	});

	itMongo(
		"a late event of a plan Polar reports active flags nothing",
		async () => {
			const t = billedApp();
			const owner = await createUser("owner");
			await createGameServer(owner.id, paid());
			await t.deps.billing.webhookHandlers().onSubscriptionUpdated?.(pastDue());
			expect(await UnpaidInvoice.countDocuments({})).toBe(0);
		}
	);
});
