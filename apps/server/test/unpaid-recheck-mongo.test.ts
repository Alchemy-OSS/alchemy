import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import { UNPAID_GRACE_DAYS } from "@alchemy/shared/billing-grace";

import { mongoUnpaidInvoices } from "../src/billing/account-unpaid";
import { runUnpaidGrace } from "../src/billing/unpaid-grace";
import {
	mongoUnpaidGraceStore,
	unpaidGraceDeps,
} from "../src/billing/unpaid-grace-store";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	paid,
	polarState,
	resetPolar,
	startJobsGiven,
	stored,
	type TestApp,
} from "./helpers/unpaid-plan-world";

/**
 * #208: a paid server is never stopped or deleted because Polar did not
 * answer. The webhook fails, so it comes again, and Polar is asked once
 * more before an unpaid server is deleted.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob, UnpaidInvoice],
});

beforeEach(resetPolar);

const DAY_MS = 24 * 60 * 60_000;
const PERIOD_END = new Date("2031-01-01T00:00:00.000Z");

const pastDue = () =>
	({
		data: { id: "sub_1", metadata: {}, status: "past_due" },
	}) as never;

const sweep = (t: TestApp) => runUnpaidGrace(unpaidGraceDeps(t.deps));

/** Polar has the server's plan as paid. */
function paidAtPolar() {
	polarState.subscriptionStatus = "active";
	polarState.subscription = {
		currentPeriodEnd: PERIOD_END,
		customerId: "cus_1",
		productId: "prod_ember",
	};
}

/** A server suspended for a failed payment, past its grace period. */
async function overdue() {
	polarState.subscriptionStatus = "past_due";
	const t = billedApp();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, paid());
	await t.deps.billing.webhookHandlers().onSubscriptionUpdated?.(pastDue());
	await GameServer.updateOne(
		{ _id: server._id },
		{
			$set: {
				"billing.unpaidSince": new Date(
					Date.now() - UNPAID_GRACE_DAYS * DAY_MS
				),
				"billing.unpaidWarnings": [0, 7, 13],
			},
		}
	);
	return { owner, server, t };
}

const pay = ({ owner, server, t }: Awaited<ReturnType<typeof overdue>>) =>
	t.request(owner, "POST", `/api/servers/${server._id.toString()}/checkout`);

describe("Polar does not answer (#208)", () => {
	itMongo("a failed payment event changes nothing and fails", async () => {
		polarState.lookupFails = true;
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		const { onSubscriptionUpdated } = t.deps.billing.webhookHandlers();
		await expect(
			Promise.resolve(onSubscriptionUpdated?.(pastDue()))
		).rejects.toThrow("polar is down");
		expect((await stored(server)).suspendedAt ?? null).toBeNull();
		expect(await mongoUnpaidInvoices.hasOpen(owner.id)).toBe(false);

		// Delivered again once Polar answers: a real failure still counts.
		polarState.lookupFails = false;
		polarState.subscriptionStatus = "past_due";
		await onSubscriptionUpdated?.(pastDue());
		expect((await stored(server)).suspendedAt).toBeInstanceOf(Date);
		expect(await mongoUnpaidInvoices.hasOpen(owner.id)).toBe(true);
	});

	itMongo("an unpaid server waits for the next sweep", async () => {
		const { server, t } = await overdue();
		polarState.lookupFails = true;
		expect((await sweep(t)).deleted).toBe(0);
		expect((await stored(server)).status).not.toBe("deleting");
		polarState.lookupFails = false;
		expect((await sweep(t)).deleted).toBe(1);
	});

	itMongo("the owner is asked to try the payment again", async () => {
		const world = await overdue();
		polarState.lookupFails = true;
		const response = await pay(world);
		expect(response.status).toBe(502);
		expect(await response.json()).toMatchObject({
			error: { code: "billing_failed" },
		});
	});
});

describe("the final backup of an unpaid server fails (#209)", () => {
	itMongo("the owner is told once", async () => {
		const { server } = await overdue();
		const id = server._id.toString();
		const now = new Date();
		expect(await mongoUnpaidGraceStore.claimBackupFailure(id, now)).toBe(false);
		await mongoUnpaidGraceStore.claimFinalBackup(id, now);
		expect(await mongoUnpaidGraceStore.claimBackupFailure(id, now)).toBe(true);
		expect(await mongoUnpaidGraceStore.claimBackupFailure(id, now)).toBe(false);
		await mongoUnpaidGraceStore.recordFinalBackupId(id, "bk_1");
		expect((await stored(server)).billing.unpaidFinalBackup).toMatchObject({
			backupId: "bk_1",
			startedAt: now,
		});
	});
});

describe("a suspended server Polar has as paid (#208)", () => {
	itMongo("runs again instead of being deleted", async () => {
		const { owner, server, t } = await overdue();
		await ProvisionJob.deleteMany({});
		paidAtPolar();
		expect((await sweep(t)).deleted).toBe(0);
		const after = await stored(server);
		expect(after.suspendedAt).toBeNull();
		expect(after.billing.unpaidSince).toBeNull();
		expect(after.billing.currentPeriodEnd).toEqual(PERIOD_END);
		expect(await startJobsGiven(t)).toEqual(["wake"]);
		expect(await mongoUnpaidInvoices.hasOpen(owner.id)).toBe(false);
	});

	itMongo("runs again when its owner wants to pay", async () => {
		const world = await overdue();
		paidAtPolar();
		const response = await pay(world);
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({
			error: { code: "payment_processing" },
		});
		expect((await stored(world.server)).suspendedAt).toBeNull();
		expect(polarState.calls).not.toContain("checkouts.create");
	});
});
