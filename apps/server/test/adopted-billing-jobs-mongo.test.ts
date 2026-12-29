import { describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { TrialAccount } from "@alchemy/db/models/trial-account.model";
import { UsageMonth } from "@alchemy/db/models/usage-month.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { FLEX_SIZES } from "@alchemy/shared/flex";
import { TRIAL } from "@alchemy/shared/trial";

import { mongoLegacyStaticIpStore } from "../src/addons/static-ip-legacy-store";
import { mongoUnpaidGraceStore } from "../src/billing/unpaid-grace-store";
import { UsageMeter } from "../src/billing/usage";
import { newFlexLedger } from "../src/flex/ledger";
import { MongoFlexStore } from "../src/flex/store";
import { adoptedAndOrdinary, idOf, storedServer } from "./helpers/adopted";
import { createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #55: the jobs that meter, charge, warn or delete for money skip an
 * adopted server, even when its record carries billing fields. Every case
 * runs the job on two servers that differ only in `adopted`.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [
		ActivityLog,
		GameServer,
		PlatformLock,
		ProvisionJob,
		TrialAccount,
		UsageMonth,
		UsageRecord,
	],
});

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const START = new Date("2026-10-23T10:00:00Z");
const AFTER_FIVE_MINUTES = new Date(START.getTime() + 5 * MINUTE_MS);

const trial = (fields: Record<string, unknown>) => ({
	active: true,
	deletionWarnedAt: null,
	freeMinutesRemaining: 1000,
	lastActiveAt: START,
	meteredThrough: null,
	upgradePlanId: null,
	...fields,
});

describe("billing jobs skip adopted servers", () => {
	itMongo("the usage meter bills no minutes", async () => {
		const polar = {
			events: { ingest: () => Promise.resolve({}) },
		} as unknown as PolarClient;
		const owner = await createUser("owner");
		const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
			billing: { meteredThrough: START, mode: "usage" },
		});
		await new UsageMeter(polar, START.getTime()).tick(AFTER_FIVE_MINUTES);
		const records = await UsageRecord.find().lean().exec();
		const billed = records.map((record) => record.serverId.toString());
		expect(billed).toEqual([idOf(ordinary)]);
		expect(records[0]?.minutesRunning).toBe(5);
		expect((await storedServer(adopted)).billing.meteredThrough).toEqual(START);
	});

	itMongo("the unpaid sweep never warns about or deletes one", async () => {
		const owner = await createUser("owner");
		const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
			billing: { mode: "usage" },
			status: "suspended",
			suspendedAt: START,
		});
		const listed = await mongoUnpaidGraceStore.listUnpaid(START);
		expect(listed.map((server) => server.id)).toEqual([idOf(ordinary)]);
		// Not even with a clock that runs already.
		await GameServer.updateOne(
			{ _id: adopted._id },
			{ $set: { "billing.unpaidSince": START } }
		).exec();
		const again = await mongoUnpaidGraceStore.listUnpaid(START);
		expect(again.map((server) => server.id)).toEqual([idOf(ordinary)]);
		const { claimFinalBackup, claimWarning, stillUnpaid } =
			mongoUnpaidGraceStore;
		expect(await claimWarning(idOf(adopted), 1)).toBe(false);
		expect(await claimFinalBackup(idOf(adopted), START)).toBe(false);
		expect(await stillUnpaid(idOf(adopted))).toBeNull();
		expect(await claimWarning(idOf(ordinary), 1)).toBe(true);
	});

	itMongo("the trial meter charges no minutes", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		await TrialAccount.create({
			freeMinutesRemaining: 1000,
			userId: owner.id,
		});
		const { adopted } = await adoptedAndOrdinary(owner.id, {
			planId: "spark",
			trial: trial({ meteredThrough: START }),
		});
		// Five minutes, for the ordinary server only.
		expect(await t.deps.trial.meter(AFTER_FIVE_MINUTES)).toBe(5);
		const account = await TrialAccount.findOne({ userId: owner.id }).lean();
		expect(account?.freeMinutesRemaining).toBe(995);
		expect((await storedServer(adopted)).trial?.meteredThrough).toEqual(START);
	});

	itMongo("the trial sweep neither warns about nor deletes one", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const now = new Date(START.getTime() + TRIAL.inactiveDeleteDays * DAY_MS);
		const unused = (lastActiveAt: Date) =>
			adoptedAndOrdinary(owner.id, {
				planId: "spark",
				status: "hibernated",
				trial: trial({ lastActiveAt }),
			});
		const warned = await unused(new Date(START.getTime() + DAY_MS));
		expect(await t.deps.trial.sweepInactive(now)).toEqual({
			deleted: 0,
			warned: 1,
		});
		const { trial: kept } = await storedServer(warned.adopted);
		expect(kept?.deletionWarnedAt).toBeNull();
		const expired = await unused(START);
		expect(await t.deps.trial.sweepInactive(now)).toEqual({
			deleted: 1,
			warned: 0,
		});
		expect((await storedServer(expired.adopted)).status).toBe("hibernated");
		expect((await storedServer(expired.ordinary)).status).toBe("deleting");
	});

	itMongo("the Flex meter charges no hours", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const { ordinary } = await adoptedAndOrdinary(owner.id, {
			billing: { flex: newFlexLedger(FLEX_SIZES["flex-4-eu"].id, START) },
		});
		const running = await new MongoFlexStore(t.deps.store).running();
		expect(running.map((record) => record.id)).toEqual([idOf(ordinary)]);
	});

	itMongo("the static address sweep sends no notice", async () => {
		const owner = await createUser("owner");
		const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
			billing: { mode: "usage" },
		});
		const store = mongoLegacyStaticIpStore("usage");
		const legacy = [{ id: idOf(ordinary), name: ordinary.name }];
		expect(await store.listUnnoticed()).toEqual([
			{ servers: legacy, userId: owner.id },
		]);
		const both = [idOf(adopted), idOf(ordinary)];
		const claimed = await store.claimNotice(both, START);
		expect(claimed).toEqual([idOf(ordinary)]);
		await GameServer.updateOne(
			{ _id: adopted._id },
			{ $set: { "billing.staticIpNoticeAt": START } }
		).exec();
		expect(await store.listUnbought(START)).toEqual(legacy);
	});
});
