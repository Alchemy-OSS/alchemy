import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import { UNPAID_GRACE_DAYS } from "@alchemy/shared/billing-grace";

import { mongoUnpaidInvoices } from "../src/billing/account-unpaid";
import { runUnpaidGrace } from "../src/billing/unpaid-grace";
import { unpaidGraceDeps } from "../src/billing/unpaid-grace-store";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	paid,
	polarState,
	resetPolar,
	stored,
} from "./helpers/unpaid-plan-world";

/**
 * #210: a paid invoice lifts the account's block even when its subscription
 * has ended, and no server is deleted while its owner's payment is refused.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob, UnpaidInvoice],
});

beforeEach(resetPolar);

const DAY_MS = 24 * 60 * 60_000;
const NOTHING = { backups: 0, deleted: 0, warned: 0 };
const later = (days: number) => new Date(Date.now() + days * DAY_MS);

/** A server suspended for a failed payment whose subscription then ended. */
async function ended(orders: string[]) {
	const t = billedApp();
	const alerts: string[] = [];
	t.deps.capacity.emailOperators = (subject) => {
		alerts.push(subject);
		return Promise.resolve();
	};
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, paid());
	polarState.subscriptionStatus = "past_due";
	await t.deps.billing.webhookHandlers().onSubscriptionUpdated?.({
		data: { id: "sub_1", metadata: {}, status: "past_due" },
	} as never);
	polarState.subscriptionStatus = "canceled";
	polarState.orders = orders;
	const sweep = (now = new Date()) =>
		runUnpaidGrace(unpaidGraceDeps(t.deps), now);
	const pay = () =>
		t.request(owner, "POST", `/api/servers/${server._id.toString()}/checkout`);
	return { alerts, owner, pay, server, sweep };
}

describe("a server whose owner cannot pay (#210)", () => {
	itMongo("is held without a date and told once", async () => {
		const { alerts, pay, server, sweep } = await ended(["void", "paid"]);
		expect(await sweep()).toEqual(NOTHING);
		expect(await sweep(later(UNPAID_GRACE_DAYS + 1))).toEqual(NOTHING);
		const { billing, suspendedAt } = await stored(server);
		expect(suspendedAt).toBeInstanceOf(Date);
		expect(billing.unpaidHeldAt).toBeInstanceOf(Date);
		expect(billing.unpaidSince).toBeNull();
		expect(alerts).toHaveLength(1);
		// The block itself stays.
		expect((await pay()).status).toBe(402);
	});

	itMongo("gets the full time once the block is lifted", async () => {
		const { owner, server, sweep } = await ended(["void"]);
		await sweep();
		await UnpaidInvoice.updateMany({}, { $set: { paidAt: new Date() } });
		expect(await mongoUnpaidInvoices.hasOpen(owner.id)).toBe(false);

		const start = later(20);
		expect((await sweep(start)).warned).toBe(1);
		const { billing } = await stored(server);
		expect(billing.unpaidSince).toEqual(start);
		expect(billing.unpaidHeldAt).toBeNull();
		expect((await sweep(later(20 + UNPAID_GRACE_DAYS))).deleted).toBe(1);
	});

	itMongo("is deleted when the invoice can be paid at Polar", async () => {
		const { alerts, server, sweep } = await ended([]);
		polarState.subscriptionStatus = "past_due";
		expect((await sweep()).warned).toBe(1);
		expect((await sweep(later(UNPAID_GRACE_DAYS + 1))).deleted).toBe(1);
		expect((await stored(server)).billing.unpaidHeldAt ?? null).toBeNull();
		expect(alerts).toEqual([]);
	});

	itMongo("nothing happens while Polar does not answer", async () => {
		const { server, sweep } = await ended(["void"]);
		polarState.lookupFails = true;
		expect(await sweep()).toEqual(NOTHING);
		expect((await stored(server)).billing.unpaidHeldAt ?? null).toBeNull();
	});
});

describe("a paid invoice of an ended subscription (#210)", () => {
	itMongo("lifts the block, and the owner can pay again", async () => {
		const { owner, pay } = await ended(["paid", "refunded", "paid"]);
		expect(await mongoUnpaidInvoices.hasOpen(owner.id)).toBe(true);
		expect((await pay()).status).toBe(200);
		expect(await mongoUnpaidInvoices.hasOpen(owner.id)).toBe(false);
	});

	itMongo("does not while an order is open or given up on", async () => {
		for (const orders of [["pending", "paid"], ["paid", "void"], []]) {
			await Promise.all([
				GameServer.deleteMany({}),
				UnpaidInvoice.deleteMany({}),
			]);
			const { owner, pay } = await ended(orders);
			expect((await pay()).status).toBe(402);
			expect(await mongoUnpaidInvoices.hasOpen(owner.id)).toBe(true);
		}
	});
});
