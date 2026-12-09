import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { UsageMonth } from "@alchemy/db/models/usage-month.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { PLANS } from "@alchemy/shared/plans";
import { STATIC_IP_NOTICE_DAYS } from "@alchemy/shared/static-ip-notice";
import mongoose, { type Types } from "mongoose";

import { meterServerUntilNow, UsageMeter } from "../src/billing/usage";
import { createGameServer, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Money review #3 and #4 against MongoDB: the meter stops at the plan's
 * monthly price, splits advances at the month end, bills `error` servers
 * by their resources, bills up to a delete and reports old buckets.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const EMBER = PLANS.ember;
/** Cents of `minutes` at Ember's running rate. */
const emberCents = (minutes: number) => (minutes * EMBER.priceHourlyCents) / 60;

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	if (mongo) {
		await Promise.all([
			GameServer.deleteMany({}),
			PlatformLock.deleteMany({}),
			UsageMonth.deleteMany({}),
			UsageRecord.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

describe("usage meter with the cap (Mongo)", () => {
	const ingested: { metadata: { minutes: number; state: string } }[] = [];
	const polar = {
		events: {
			ingest: (args: { events: (typeof ingested)[number][] }) => {
				ingested.push(...args.events);
				return Promise.resolve({});
			},
		},
	} as unknown as PolarClient;
	const START = new Date("2026-10-23T10:00:00Z");
	const minutesOf = async (serverId: Types.ObjectId) => {
		const records = await UsageRecord.find({ serverId }).lean();
		return {
			capped: records.reduce(
				(sum, record) => sum + (record.cappedMinutes?.running ?? 0),
				0
			),
			hibernated: records.reduce((sum, r) => sum + r.minutesHibernated, 0),
			running: records.reduce((sum, r) => sum + r.minutesRunning, 0),
		};
	};

	itMongo(
		"minutes past the plan price are kept for audit and not sent to Polar",
		async () => {
			ingested.length = 0;
			const owner = await createUser("cap");
			const server = await createGameServer(owner.id, {
				billing: { meteredThrough: START, mode: "usage" },
			});
			await UsageMonth.create({
				billedCents: EMBER.priceMonthlyCents - emberCents(2),
				month: "2026-10",
				serverId: server._id,
				userId: owner.id,
			});
			await new UsageMeter(polar, START.getTime()).tick(
				new Date(START.getTime() + 5 * MINUTE_MS)
			);
			expect(await minutesOf(server._id)).toEqual({
				capped: 3,
				hibernated: 0,
				running: 2,
			});
			const sent = ingested.filter((e) => e.metadata.state === "running");
			expect(sent.reduce((sum, e) => sum + e.metadata.minutes, 0)).toBe(2);
			const ledger = await UsageMonth.findOne({ serverId: server._id }).lean();
			expect(ledger?.billedCents).toBeCloseTo(EMBER.priceMonthlyCents, 6);
			expect(ledger?.cappedMinutes?.running).toBe(3);
		}
	);

	itMongo(
		"an advance stops at the month end; each month has its own cap",
		async () => {
			const owner = await createUser("month");
			const server = await createGameServer(owner.id, {
				billing: {
					meteredThrough: new Date("2026-10-31T23:50:00Z"),
					mode: "usage",
				},
			});
			await meterServerUntilNow(server._id, new Date("2026-11-01T00:10:00Z"));
			const ledgers = await UsageMonth.find({ serverId: server._id })
				.sort({ month: 1 })
				.lean();
			expect(ledgers.map((l) => [l.month, l.billedCents])).toEqual([
				["2026-10", emberCents(10)],
				["2026-11", emberCents(10)],
			]);
		}
	);

	itMongo(
		"error servers bill what is left at Hetzner, or nothing",
		async () => {
			const owner = await createUser("error");
			const volumeOnly = await createGameServer(owner.id, {
				billing: { meteredThrough: START, mode: "usage" },
				hetzner: { serverId: null, volumeId: "vol-1" },
				status: "error",
			});
			const nothing = await createGameServer(owner.id, {
				billing: { meteredThrough: START, mode: "usage" },
				status: "error",
			});
			await new UsageMeter(polar, START.getTime()).tick(
				new Date(START.getTime() + 5 * MINUTE_MS)
			);
			expect(await minutesOf(volumeOnly._id)).toEqual({
				capped: 0,
				hibernated: 5,
				running: 0,
			});
			expect(await UsageRecord.countDocuments({ serverId: nothing._id })).toBe(
				0
			);
			const fresh = await GameServer.findById(nothing._id).lean();
			expect(fresh?.billing.meteredThrough).toBeNull();
		}
	);

	itMongo(
		"a delete bills up to the delete moment, a long gap included",
		async () => {
			const owner = await createUser("final");
			const now = new Date(START.getTime() + 10 * DAY_MS + 7 * MINUTE_MS);
			const server = await createGameServer(owner.id, {
				billing: { meteredThrough: START, mode: "usage" },
			});
			await meterServerUntilNow(server._id, now);
			const total = (now.getTime() - START.getTime()) / MINUTE_MS;
			expect((await minutesOf(server._id)).running).toBe(total);
			const fresh = await GameServer.findById(server._id).lean();
			expect(fresh?.billing.meteredThrough).toEqual(now);
			expect(fresh?.billing.pendingMeter ?? null).toBeNull();
		}
	);

	itMongo("a server not billed by usage is left alone on delete", async () => {
		const owner = await createUser("sub");
		const server = await createGameServer(owner.id, {
			billing: { meteredThrough: null, mode: "subscription" },
		});
		await meterServerUntilNow(server._id, new Date(START.getTime() + DAY_MS));
		expect(await UsageRecord.countDocuments({})).toBe(0);
	});

	itMongo("old unsent buckets are still reported", async () => {
		ingested.length = 0;
		const owner = await createUser("old");
		const server = await createGameServer(owner.id, {
			billing: { mode: "usage" },
			status: "deleted",
		});
		await UsageRecord.create({
			minutesHibernated: 0,
			minutesRunning: 30,
			periodStart: new Date("2026-09-01T10:00:00Z"),
			planId: "ember",
			planScopedIds: true,
			serverId: server._id,
			status: "pending",
			userId: owner.id,
		});
		await new UsageMeter(polar, START.getTime()).tick(START);
		expect(ingested.map((e) => e.metadata.minutes)).toEqual([30]);
	});

	itMongo(
		"after a plan change minutes bill at the new plan; the cap is the higher plan for that day",
		async () => {
			const owner = await createUser("upgrade");
			const server = await createGameServer(owner.id, {
				billing: { meteredThrough: START, mode: "usage" },
			});
			await meterServerUntilNow(
				server._id,
				new Date(START.getTime() + 30 * MINUTE_MS)
			);
			await GameServer.updateOne(
				{ _id: server._id },
				{ $set: { planId: "blaze" } }
			).exec();
			await meterServerUntilNow(
				server._id,
				new Date(START.getTime() + 60 * MINUTE_MS)
			);
			const records = await UsageRecord.find({ serverId: server._id }).lean();
			expect(records.map((r) => [r.planId, r.minutesRunning]).sort()).toEqual([
				["blaze", 30],
				["ember", 30],
			]);
			const ledger = await UsageMonth.findOne({ serverId: server._id }).lean();
			expect(ledger?.dayPrices?.["23"]).toBe(PLANS.blaze.priceMonthlyCents);
			expect(ledger?.billedCents).toBeCloseTo(
				emberCents(30) + (30 * PLANS.blaze.priceHourlyCents) / 60,
				6
			);
		}
	);

	itMongo(
		"a pre-v5 Floating IP is billed only once its notice period is over",
		async () => {
			const owner = await createUser("legacy-ip");
			const notice = (daysAgo: number) =>
				new Date(Date.now() - daysAgo * DAY_MS);
			const billed = await createGameServer(owner.id, {
				billing: {
					meteredThrough: START,
					mode: "usage",
					staticIpNoticeAt: notice(STATIC_IP_NOTICE_DAYS + 1),
				},
				status: "hibernated",
			});
			const stillFree = await createGameServer(owner.id, {
				billing: {
					meteredThrough: START,
					mode: "usage",
					staticIpNoticeAt: notice(STATIC_IP_NOTICE_DAYS - 1),
				},
				status: "hibernated",
			});
			await new UsageMeter(polar, START.getTime()).tick(
				new Date(START.getTime() + 5 * MINUTE_MS)
			);
			const ipMinutes = async (serverId: Types.ObjectId) =>
				(await UsageRecord.findOne({ serverId }).lean())?.minutesStaticIp ?? 0;
			expect(await ipMinutes(billed._id)).toBe(5);
			expect(await ipMinutes(stillFree._id)).toBe(0);
		}
	);
});
