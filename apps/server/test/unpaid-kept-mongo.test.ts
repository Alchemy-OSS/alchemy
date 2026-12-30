import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UNPAID_GRACE_DAYS } from "@alchemy/shared/billing-grace";

import { suspendServer } from "../src/billing/suspension";
import { runUnpaidGrace } from "../src/billing/unpaid-grace";
import { unpaidGraceDeps } from "../src/billing/unpaid-grace-store";
import { stopUnpaidServers } from "../src/billing/unpaid-plan";
import { createGameServer, createUser } from "./helpers/app";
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
 * A server stopped because nobody pays for it yet is promised that its
 * files are kept: the grace sweep that runs right after must never warn
 * about it or delete it, also not when it started its clock earlier.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

beforeEach(resetPolar);

const DAY_MS = 24 * 60 * 60_000;
const later = (days: number) => new Date(Date.now() + days * DAY_MS);

/** The two chores of one maintenance pass, at a point in time. */
async function pass(t: TestApp, now = new Date()) {
	await stopUnpaidServers(t.deps);
	return runUnpaidGrace(unpaidGraceDeps(t.deps), now);
}

const NOTHING = { backups: 0, deleted: 0, warned: 0 };

/** As the sweep left a stopped server before the mark existed. */
async function withOldClock(
	server: GameServerDoc,
	fields: Record<string, unknown> = {}
) {
	await GameServer.updateOne(
		{ _id: server._id },
		{
			$set: {
				"billing.unpaidSince": later(-UNPAID_GRACE_DAYS),
				"billing.unpaidWarnings": [0, 7, 13],
				...fields,
			},
			$unset: { "billing.unpaidKept": 1 },
		}
	);
}

describe("a server stopped with the promise to keep its files", () => {
	itMongo("is never warned about or deleted", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		expect(await pass(t)).toEqual(NOTHING);
		expect(await pass(t, later(UNPAID_GRACE_DAYS + 1))).toEqual(NOTHING);
		const after = await stored(server);
		expect(after.suspendedAt).toBeInstanceOf(Date);
		expect(after.billing.unpaidKept).toBe(true);
		expect(after.billing.unpaidSince ?? null).toBeNull();
	});

	itMongo("gets a deletion taken back that was announced", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		await pass(t);
		// The machine is asleep by now, so the status line changed.
		await withOldClock(server, {
			"billing.unpaidFinalBackup": { backupId: null, startedAt: new Date() },
			status: "suspended",
			statusMessage: "Asleep",
		});
		await ProvisionJob.deleteMany({});

		expect(await pass(t)).toEqual(NOTHING);
		const after = await stored(server);
		expect(after.status).toBe("suspended");
		expect(after.billing.unpaidKept).toBe(true);
		expect(after.billing.unpaidSince).toBeNull();
		expect(after.billing.unpaidWarnings).toEqual([]);
		expect(after.billing.unpaidFinalBackup).toBeNull();
		// Woken for its last backup: it goes back to sleep.
		const jobs = await ProvisionJob.find({ serverId: server._id }).lean();
		expect(jobs.map(({ action }) => action)).toEqual(["hibernate"]);
		const told = () =>
			ActivityLog.countDocuments({
				serverId: server._id,
				type: "billing.deletion_canceled",
			});
		expect(await told()).toBe(1);
		await pass(t);
		expect(await told()).toBe(1);
	});

	itMongo("loses the mark once paid, so a later lapse counts", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		await pass(t);
		await t.deps.billing
			.webhookHandlers()
			.onOrderPaid?.(paidOrder(server, "sub_new"));
		const running = await stored(server);
		expect(running.suspendedAt).toBeNull();
		expect(running.billing.unpaidKept ?? null).toBeNull();

		await suspendServer(t.deps, running, {
			paymentFailed: true,
			reason: "past due",
			subscriptionId: "sub_new",
		});
		const lapsed = await stored(server);
		expect(lapsed.billing.unpaidKept).toBe(false);
		expect(lapsed.billing.unpaidSince).toBeInstanceOf(Date);
	});
});

describe("a server whose payment stopped", () => {
	itMongo("is still deleted after the grace period", async () => {
		polarState.subscriptionStatus = "past_due";
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		await suspendServer(t.deps, await stored(server), {
			paymentFailed: true,
			reason: "past due",
			subscriptionId: "sub_1",
		});
		// Suspended before the mark existed: settled as one to delete.
		await withOldClock(server);
		expect((await pass(t)).deleted).toBe(1);
		expect((await stored(server)).billing.unpaidKept).toBe(false);
	});
});
