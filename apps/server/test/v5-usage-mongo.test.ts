import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { UsageMinimum } from "@alchemy/db/models/usage-minimum.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { PLANS, USAGE_MINIMUM_MONTHLY_CENTS } from "@alchemy/shared/plans";
import mongoose from "mongoose";

import { UsageMeter } from "../src/billing/usage";
import { hourBucket } from "../src/billing/usage-apply";
import { settleUsageMinimums } from "../src/billing/usage-minimum";
import { createGameServer, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * v5 usage metering against MongoDB: the static IP add-on, VM hour round
 * ups, waking servers waiting for capacity and the monthly minimum. The
 * other v5 routes and jobs are in `v5-mongo.test.ts`.
 */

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
			UsageRecord.deleteMany({}),
			UsageMinimum.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

describe("v5 usage metering (B2, H3, minimum)", () => {
	const ingested: {
		events: { metadata: { state: string; minutes: number } }[];
	}[] = [];
	const polar = {
		events: {
			ingest: (args: (typeof ingested)[number]) => {
				ingested.push(args);
				return Promise.resolve({});
			},
		},
	} as unknown as PolarClient;

	itMongo(
		"the add-on is metered; pre-v5 Floating IPs stay free; VM hours round up",
		async () => {
			ingested.length = 0;
			const owner = await createUser("meter");
			const start = hourBucket(new Date()).getTime();
			const withIp = await createGameServer(owner.id, {
				billing: { mode: "usage" },
				staticIp: true,
				status: "hibernated",
			});
			await createGameServer(owner.id, {
				billing: { mode: "usage" },
				status: "hibernated",
			});
			await createGameServer(owner.id, {
				billing: {
					mode: "usage",
					vmRoundUps: [
						{
							createdAt: new Date(start),
							endedAt: new Date(start + 10 * 60_000),
							id: "x:vm:1",
							planId: "ember",
							userId: owner.id,
						},
					],
				},
				status: "deleted",
			});
			await new UsageMeter(polar, start).tick(new Date(start + 5 * 60_000));
			const states = ingested.flatMap((call) =>
				call.events.map((event) => event.metadata.state)
			);
			expect(states.filter((state) => state === "static_ip")).toHaveLength(1);
			const ipRecord = await UsageRecord.findOne({
				serverId: withIp._id,
			}).lean();
			expect(ipRecord?.minutesStaticIp).toBe(5);
			const roundUp = ingested
				.flatMap((call) => call.events)
				.find((event) => event.metadata.state === "running");
			expect(roundUp?.metadata.minutes).toBe(50);
			expect(
				(await GameServer.findOne({ status: "deleted" }).lean())?.billing
					.vmRoundUps
			).toEqual([]);
		}
	);

	itMongo(
		"a waking server waiting for capacity bills Volume time only",
		async () => {
			ingested.length = 0;
			const owner = await createUser("waiting");
			await createGameServer(owner.id, {
				billing: { mode: "usage" },
				status: "waking",
				wakeCapacity: { attempts: 1, notifiedAt: null, since: new Date() },
			});
			const start = hourBucket(new Date()).getTime();
			await new UsageMeter(polar, start).tick(new Date(start + 5 * 60_000));
			const record = await UsageRecord.findOne({}).lean();
			expect(record?.minutesRunning).toBe(0);
			expect(record?.minutesHibernated).toBe(5);
		}
	);

	itMongo("months below the minimum get one shortfall row", async () => {
		const owner = await createUser("small");
		const server = await createGameServer(owner.id, {
			billing: { mode: "usage" },
		});
		await UsageRecord.create({
			minutesHibernated: 0,
			minutesRunning: 60,
			periodStart: new Date("2026-08-10T10:00:00Z"),
			planId: "spark",
			serverId: server._id,
			status: "sent",
			userId: owner.id,
		});
		const now = new Date("2026-09-02T00:00:00Z");
		expect(await settleUsageMinimums(now)).toBe(1);
		expect(await settleUsageMinimums(now)).toBe(0);
		const row = await UsageMinimum.findOne({ userId: owner.id }).lean();
		expect(row?.month).toBe("2026-08");
		expect(row?.shortfallCents).toBe(
			Math.ceil(USAGE_MINIMUM_MONTHLY_CENTS - PLANS.spark.priceHourlyCents)
		);
	});
});
