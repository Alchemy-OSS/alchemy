import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { AccountAddon } from "@alchemy/db/models/account-addon.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { UsageMinimum } from "@alchemy/db/models/usage-minimum.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { ADDON_PRICES, addonHourlyCents } from "@alchemy/shared/addon-prices";
import {
	PLANS,
	USAGE_MINIMUM_EVENT_NAME,
	USAGE_MINIMUM_MONTHLY_CENTS,
} from "@alchemy/shared/plans";
import mongoose from "mongoose";
import { openedRow } from "../src/billing/account-addon-store";
import {
	SETTLE_BEFORE_END_MS,
	SETTLE_WITH_SERVERS_BEFORE_END_MS,
} from "../src/billing/usage-ending";
import {
	BACKOFF_BASE_MS,
	BACKOFF_MAX_MS,
	minimumShortfallCents,
	monthRange,
	recordCents,
	reportUsageMinimums,
	SETTLE_AFTER_MONTH_END_MS,
	settleAndReportMinimums,
	settleUsageMinimums,
} from "../src/billing/usage-minimum";
import { createGameServer } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * v7 M12: the usage-mode monthly minimum (money code), with a fake
 * `polar.events.ingest` and fixed clocks only.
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
			AccountAddon.deleteMany({}),
			GameServer.deleteMany({}),
			UsageMinimum.deleteMany({}),
			UsageRecord.deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

interface IngestCall {
	events: {
		externalCustomerId: string;
		externalId: string;
		metadata: Record<string, unknown>;
		name: string;
		timestamp: Date;
	}[];
}

function fakePolar(fail: Error | null = null) {
	const calls: IngestCall[] = [];
	const polar = {
		events: {
			ingest: (input: IngestCall) => {
				calls.push(input);
				return fail ? Promise.reject(fail) : Promise.resolve({});
			},
		},
	} as unknown as PolarClient;
	return { calls, polar };
}

const AUGUST_SETTLED = new Date("2026-09-02T00:00:00Z");

function pendingRow(
	userId: string,
	fields: Partial<{
		attempts: number;
		month: string;
		nextAttemptAt: Date | null;
		shortfallCents: number;
	}> = {}
) {
	return UsageMinimum.create({
		meteredCents: 120,
		month: "2026-08",
		shortfallCents: 180,
		userId,
		...fields,
	});
}

describe("v7 M12: usage minimum (pure)", () => {
	itMongo("shortfall and record cents", () => {
		expect(minimumShortfallCents(0)).toBe(USAGE_MINIMUM_MONTHLY_CENTS);
		expect(minimumShortfallCents(USAGE_MINIMUM_MONTHLY_CENTS + 1)).toBe(0);
		expect(minimumShortfallCents(299.2)).toBe(1);
		// Unknown plan: only the static IP minutes count.
		expect(
			recordCents({
				minutesHibernated: 0,
				minutesRunning: 60,
				minutesStaticIp: 0,
				planId: "no-such-plan" as never,
				userId: "u",
			})
		).toBe(0);
		expect(monthRange("2026-12").end.toISOString()).toBe(
			"2027-01-01T00:00:00.000Z"
		);
		return Promise.resolve();
	});
});

describe("v7 M12: reportUsageMinimums", () => {
	itMongo("ingests pending rows once and marks them sent", async () => {
		await pendingRow("user-a");
		await pendingRow("user-b", { month: "2026-07", shortfallCents: 50 });
		const { calls, polar } = fakePolar();
		expect(await reportUsageMinimums(polar, AUGUST_SETTLED)).toBe(2);
		expect(calls).toHaveLength(1);
		const events = calls[0]?.events ?? [];
		expect(events.map((event) => event.externalId).sort()).toEqual([
			"minimum:user-a:2026-08",
			"minimum:user-b:2026-07",
		]);
		const a = events.find((event) => event.externalCustomerId === "user-a");
		expect(a?.name).toBe(USAGE_MINIMUM_EVENT_NAME);
		expect(a?.metadata).toEqual({
			cents: 180,
			meteredCents: 120,
			month: "2026-08",
		});
		expect(a?.timestamp).toEqual(AUGUST_SETTLED);
		const rows = await UsageMinimum.find({}).lean();
		for (const row of rows) {
			expect(row.status).toBe("sent");
			expect(row.lastError).toBeNull();
			expect(row.nextAttemptAt).toBeNull();
			expect(row.reportedAt).toEqual(AUGUST_SETTLED);
		}
		// Nothing pending: no second ingest.
		expect(await reportUsageMinimums(polar, AUGUST_SETTLED)).toBe(0);
		expect(calls).toHaveLength(1);
	});

	itMongo("a failed ingest backs off per row", async () => {
		await pendingRow("fresh");
		await pendingRow("retried", { attempts: 3, month: "2026-07" });
		await pendingRow("capped", { attempts: 10, month: "2026-06" });
		const { polar } = fakePolar(new Error(`polar down ${"x".repeat(900)}`));
		expect(await reportUsageMinimums(polar, AUGUST_SETTLED)).toBe(0);
		const byUser = new Map(
			(await UsageMinimum.find({}).lean()).map((row) => [row.userId, row])
		);
		const at = (userId: string) =>
			byUser.get(userId)?.nextAttemptAt?.getTime() ?? 0;
		const now = AUGUST_SETTLED.getTime();
		expect(at("fresh")).toBe(now + BACKOFF_BASE_MS);
		expect(at("retried")).toBe(now + BACKOFF_BASE_MS * 2 ** 3);
		expect(at("capped")).toBe(now + BACKOFF_MAX_MS);
		for (const row of byUser.values()) {
			expect(row.status).toBe("pending");
			expect(row.lastError?.length).toBe(500);
			expect(row.lastError?.startsWith("polar down")).toBe(true);
		}
		expect(byUser.get("fresh")?.attempts).toBe(1);
		expect(byUser.get("retried")?.attempts).toBe(4);
	});

	itMongo("rows waiting for their retry are not picked up", async () => {
		await pendingRow("later", {
			nextAttemptAt: new Date(AUGUST_SETTLED.getTime() + 60_000),
		});
		await pendingRow("due", {
			month: "2026-07",
			nextAttemptAt: new Date(AUGUST_SETTLED.getTime() - 1),
		});
		const { calls, polar } = fakePolar();
		expect(await reportUsageMinimums(polar, AUGUST_SETTLED)).toBe(1);
		expect(calls[0]?.events.map((event) => event.externalCustomerId)).toEqual([
			"due",
		]);
		const later = await UsageMinimum.findOne({ userId: "later" }).lean();
		expect(later?.status).toBe("pending");
	});
});

describe("v7 M12: settleAndReportMinimums", () => {
	const usage = (userId: string, minutesRunning: number) =>
		UsageRecord.create({
			minutesHibernated: 0,
			minutesRunning,
			periodStart: new Date("2026-08-10T10:00:00Z"),
			planId: "spark",
			serverId: new mongoose.Types.ObjectId(),
			status: "sent",
			userId,
		});

	itMongo("is a no-op before SETTLE_AFTER_MONTH_END_MS", async () => {
		await usage("early", 60);
		const { calls, polar } = fakePolar();
		const tooEarly = new Date(
			Date.UTC(2026, 8, 1) + SETTLE_AFTER_MONTH_END_MS - 1
		);
		expect(await settleUsageMinimums(tooEarly, "2026-08")).toBe(0);
		expect(await settleAndReportMinimums(polar, tooEarly)).toBe(0);
		expect(await UsageMinimum.countDocuments()).toBe(0);
		expect(calls).toHaveLength(0);
	});

	itMongo("settles the previous month, then reports it", async () => {
		await usage("small", 60);
		// A month's worth of running: above the minimum, no row.
		await usage("big", 31 * 24 * 60);
		const { calls, polar } = fakePolar();
		const settled = new Date(
			Date.UTC(2026, 8, 1) + SETTLE_AFTER_MONTH_END_MS + 1
		);
		expect(await settleAndReportMinimums(polar, settled)).toBe(1);
		expect(calls[0]?.events[0]?.externalId).toBe("minimum:small:2026-08");
		const row = await UsageMinimum.findOne({ userId: "small" }).lean();
		expect(row?.status).toBe("sent");
		expect(await UsageMinimum.countDocuments({ userId: "big" })).toBe(0);
		// Once per process and month: the second call only reports (nothing).
		expect(await settleAndReportMinimums(polar, settled)).toBe(0);
	});

	itMongo(
		"account add-ons billed in the month count toward the minimum",
		async () => {
			await usage("support", 60);
			await usage("plain", 60);
			// Priority support for the whole of August (and a little of July
			// and September, which do not count).
			await AccountAddon.create({
				...openedRow(
					"support",
					"priority-support",
					1,
					new Date("2026-07-31T00:00:00Z")
				),
				meteredThrough: new Date("2026-09-01T00:30:00Z"),
			});
			// An account add-on without any usage bucket gets no minimum row.
			await AccountAddon.create({
				...openedRow(
					"no-buckets",
					"priority-support",
					1,
					new Date("2026-08-01T00:00:00Z")
				),
				meteredThrough: new Date("2026-08-02T00:00:00Z"),
			});
			const august = monthRange("2026-08");
			// A month of priority support is above the minimum on its own.
			expect(
				31 * 24 * addonHourlyCents(ADDON_PRICES["priority-support"])
			).toBeGreaterThan(USAGE_MINIMUM_MONTHLY_CENTS);
			expect(
				await settleUsageMinimums(
					new Date(august.end.getTime() + SETTLE_AFTER_MONTH_END_MS + 1),
					"2026-08"
				)
			).toBe(1);
			expect(await UsageMinimum.countDocuments({ userId: "plain" })).toBe(1);
			expect(await UsageMinimum.countDocuments({ userId: "support" })).toBe(0);
			expect(await UsageMinimum.countDocuments({ userId: "no-buckets" })).toBe(
				0
			);
		}
	);
});

describe("#241: the minimum of an account that leaves", () => {
	const PERIOD_END = new Date("2026-08-20T12:00:00Z");
	const beforeEnd = (ms: number) => new Date(PERIOD_END.getTime() - ms);

	/** An hour of August usage on a server of a subscription set to end. */
	async function endingAccount(
		userId: string,
		status = "deleted",
		billing: Record<string, unknown> = {},
		minutesRunning = 60
	) {
		await createGameServer(userId, {
			billing: {
				currentPeriodEnd: PERIOD_END,
				endingSubscriptionId: `sub_${userId}`,
				mode: "usage",
				subscriptionId: `sub_${userId}`,
				...billing,
			},
			planId: "spark",
			status,
		});
		await UsageRecord.create({
			minutesHibernated: 0,
			minutesRunning,
			periodStart: new Date("2026-08-10T10:00:00Z"),
			planId: "spark",
			serverId: new mongoose.Types.ObjectId(),
			status: "sent",
			userId,
		});
	}

	itMongo("is sent once, before the subscription ends", async () => {
		await endingAccount("leaves");
		const { calls, polar } = fakePolar();
		// Too early: the owner may still come back.
		const early = beforeEnd(SETTLE_BEFORE_END_MS + 1);
		expect(await settleAndReportMinimums(polar, early)).toBe(0);
		const now = beforeEnd(SETTLE_BEFORE_END_MS);
		expect(await settleAndReportMinimums(polar, now)).toBe(1);
		const event = calls[0]?.events[0];
		expect(event?.externalId).toBe("minimum:leaves:2026-08");
		// Polar puts it on the last invoice by its time.
		expect(event?.timestamp.getTime()).toBeLessThan(PERIOD_END.getTime());
		// Neither the next tick nor the end of the month sends it again.
		expect(await settleAndReportMinimums(polar, beforeEnd(1))).toBe(0);
		expect(await settleUsageMinimums(AUGUST_SETTLED, "2026-08")).toBe(0);
		expect(calls).toHaveLength(1);
	});

	/** Cents of `minutes` of a running `spark` server. */
	const running = (minutes: number) =>
		(minutes * PLANS.spark.priceHourlyCents) / 60;
	const lastHour = beforeEnd(SETTLE_WITH_SERVERS_BEFORE_END_MS);

	itMongo("is sent for servers that still exist, less their rest", async () => {
		// Metered up to 20 minutes before the tick.
		await endingAccount("running", "active", {
			meteredThrough: new Date(lastHour.getTime() - 20 * 60_000),
		});
		await endingAccount("asleep", "hibernated", { meteredThrough: lastHour });
		const { calls, polar } = fakePolar();
		expect(
			await settleAndReportMinimums(polar, new Date(lastHour.getTime() - 1))
		).toBe(0);
		expect(await settleAndReportMinimums(polar, lastHour)).toBe(2);
		const events = calls[0]?.events ?? [];
		const cents = (userId: string) =>
			Number(
				events.find((event) => event.externalCustomerId === userId)?.metadata
					.cents
			);
		// 60 minutes used, 80 left to the end, and a started hour.
		const most = running(60 + 80 + 60);
		expect(cents("running")).toBe(minimumShortfallCents(most));
		// It can be woken: counted as awake.
		expect(cents("asleep")).toBe(minimumShortfallCents(running(60 + 60 + 60)));
		// Whatever it still uses: not above the minimum (whole cents).
		expect(most + cents("running")).toBeLessThan(
			USAGE_MINIMUM_MONTHLY_CENTS + 1
		);
		for (const event of events) {
			expect(event.timestamp.getTime()).toBeLessThan(PERIOD_END.getTime());
		}
		// Once: not on the next tick, not with the month.
		expect(await settleAndReportMinimums(polar, beforeEnd(60_000))).toBe(0);
		expect(await settleUsageMinimums(AUGUST_SETTLED, "2026-08")).toBe(0);
		expect(calls).toHaveLength(1);
	});

	itMongo("is not sent when the rest can reach the minimum", async () => {
		// An hour of running below the minimum.
		const minutes = Math.floor(USAGE_MINIMUM_MONTHLY_CENTS / running(1)) - 60;
		await endingAccount(
			"close",
			"active",
			{ meteredThrough: lastHour },
			minutes
		);
		const { calls, polar } = fakePolar();
		expect(await settleAndReportMinimums(polar, lastHour)).toBe(0);
		expect(calls).toHaveLength(0);
		expect(await UsageMinimum.countDocuments()).toBe(0);
	});

	itMongo("counts an account add-on until the end", async () => {
		await endingAccount("support", "hibernated", { meteredThrough: lastHour });
		await AccountAddon.create(
			openedRow("support", "priority-support", 1, lastHour)
		);
		const { calls, polar } = fakePolar();
		expect(await settleAndReportMinimums(polar, lastHour)).toBe(1);
		expect(calls[0]?.events[0]?.metadata.cents).toBe(
			minimumShortfallCents(
				running(60 + 60 + 60) +
					addonHourlyCents(ADDON_PRICES["priority-support"])
			)
		);
	});

	itMongo("counts the rest of the month only, not of the next", async () => {
		const now = new Date("2026-08-31T23:45:00Z");
		await endingAccount("edge", "active", {
			currentPeriodEnd: new Date("2026-09-01T00:30:00Z"),
			meteredThrough: now,
		});
		const { calls, polar } = fakePolar();
		expect(await settleAndReportMinimums(polar, now)).toBe(1);
		const event = calls[0]?.events[0];
		expect(event?.externalId).toBe("minimum:edge:2026-08");
		expect(event?.metadata.cents).toBe(
			minimumShortfallCents(running(60 + 15 + 60))
		);
	});

	itMongo("a failed report is repeated on the next tick", async () => {
		await endingAccount("retry", "active", { meteredThrough: lastHour });
		const down = fakePolar(new Error("polar down"));
		expect(await settleAndReportMinimums(down.polar, lastHour)).toBe(0);
		const { calls, polar } = fakePolar();
		const next = new Date(lastHour.getTime() + 5 * 60_000);
		expect(await settleAndReportMinimums(polar, next)).toBe(1);
		const first = down.calls[0]?.events[0];
		const second = calls[0]?.events[0];
		expect(first?.externalId).toBe("minimum:retry:2026-08");
		expect(second).toEqual({ ...first, timestamp: next } as typeof second);
	});

	itMongo("is dropped when the owner resumes before it was sent", async () => {
		await endingAccount("resumes", "active", { meteredThrough: lastHour });
		const down = fakePolar(new Error("polar down"));
		await settleAndReportMinimums(down.polar, lastHour);
		expect(await UsageMinimum.countDocuments({ status: "pending" })).toBe(1);
		await GameServer.updateMany(
			{ userId: "resumes" },
			{ $set: { "billing.endingSubscriptionId": null } }
		);
		const { calls, polar } = fakePolar();
		// Past the backoff of the failed report.
		const later = new Date(lastHour.getTime() + BACKOFF_BASE_MS);
		expect(await settleAndReportMinimums(polar, later)).toBe(0);
		expect(calls).toHaveLength(0);
		// The month settles it as usual, on what was really used.
		expect(await settleUsageMinimums(AUGUST_SETTLED, "2026-08")).toBe(1);
		const row = await UsageMinimum.findOne({ userId: "resumes" }).lean();
		expect(row?.shortfallCents).toBe(minimumShortfallCents(running(60)));
	});

	itMongo("waits for the month while a subscription goes on", async () => {
		await endingAccount("stays");
		await createGameServer("stays", {
			billing: { mode: "usage", subscriptionId: "sub_new" },
			status: "active",
		});
		const { calls, polar } = fakePolar();
		expect(await settleAndReportMinimums(polar, beforeEnd(60_000))).toBe(0);
		expect(calls).toHaveLength(0);
		expect(await settleUsageMinimums(AUGUST_SETTLED, "2026-08")).toBe(1);
	});
});
