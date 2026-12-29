import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { CreditAutoTopUp } from "@alchemy/db/models/credit-auto-top-up.model";

import type {
	AutoTopUpRecord,
	TopUpAttempt,
} from "../src/credits/auto-top-up-store";
import { MongoAutoTopUpStore } from "../src/credits/auto-top-up-store-mongo";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * The MongoDB store of auto top-up (#80): one conditional write per rule,
 * so only one top-up runs per account and only under the consent it was
 * started with. Needs MongoDB (skipped without it).
 */

let mongo: TestMongo | null = null;
const itMongo = mongoTest(() => mongo);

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
		await CreditAutoTopUp.deleteMany({});
	}
});

const ACCOUNT = "user-1";
const MONTH = "2026-12";
const NOW = new Date("2026-12-01T10:00:00.000Z");
const LATER = new Date("2026-12-01T10:05:00.000Z");
const SETTINGS = {
	consentAt: NOW,
	enabled: true,
	monthlyCapCents: 5000,
	packId: "pack-1000",
	thresholdCredits: 200,
};
const OFF = { ...SETTINGS, consentAt: null, enabled: false };

function attempt(id = "a1"): TopUpAttempt {
	return {
		consentAt: NOW,
		creditedUnits: 300,
		id,
		orderId: null,
		packId: "pack-1000",
		priceCents: 1000,
		startedAt: NOW,
	};
}

const store = new MongoAutoTopUpStore();

async function read(): Promise<AutoTopUpRecord> {
	const record = await store.get(ACCOUNT);
	if (!record) {
		throw new Error("no auto top-up record");
	}
	return record;
}

/** Settings saved and one top-up running. */
async function running(): Promise<TopUpAttempt> {
	await store.saveSettings(ACCOUNT, SETTINGS);
	const started = attempt();
	expect(await store.claim(await read(), started, MONTH, 1000)).toBe(true);
	return started;
}

describe("MongoAutoTopUpStore", () => {
	itMongo("parallel claims start one top-up", async () => {
		expect(await store.get(ACCOUNT)).toBeNull();
		await store.saveSettings(ACCOUNT, SETTINGS);
		const before = await read();
		const claims = await Promise.all(
			Array.from({ length: 10 }, (_, index) =>
				store.claim(before, attempt(`a${index}`), MONTH, 1000)
			)
		);
		expect(claims.filter(Boolean)).toHaveLength(1);
		expect(await read()).toMatchObject({ month: MONTH, spentCents: 1000 });
	});

	itMongo("a claim on settings that changed meanwhile fails", async () => {
		await store.saveSettings(ACCOUNT, SETTINGS);
		const before = await read();
		await store.saveSettings(ACCOUNT, { ...SETTINGS, monthlyCapCents: 1000 });
		expect(await store.claim(before, attempt(), MONTH, 1000)).toBe(false);
		await store.saveSettings(ACCOUNT, OFF);
		expect(await store.claim(await read(), attempt(), MONTH, 1000)).toBe(false);
	});

	itMongo("a paid top-up is recorded once and keeps the month", async () => {
		const started = await running();
		expect(await store.saveOrder(ACCOUNT, started, "order-1")).toBe(true);
		expect(await store.saveOrder(ACCOUNT, started, "order-2")).toBe(false);
		expect((await read()).attempt?.orderId).toBe("order-1");
		const paid = await Promise.all(
			Array.from({ length: 5 }, () => store.markPaid(ACCOUNT, started, LATER))
		);
		expect(paid.filter(Boolean)).toHaveLength(1);
		await store.saveSettings(ACCOUNT, SETTINGS);
		expect(await read()).toMatchObject({
			attempt: null,
			creditedBefore: 300,
			lastTopUpAt: LATER,
			spentCents: 1000,
		});
	});

	itMongo("a refusal pauses and gives the amount back once", async () => {
		const started = await running();
		expect(await store.release(ACCOUNT, started, "payment_failed")).toBe(true);
		expect(await store.release(ACCOUNT, started, "payment_failed")).toBe(false);
		const paused = await read();
		expect(paused).toMatchObject({
			attempt: null,
			pausedReason: "payment_failed",
			spentCents: 0,
		});
		expect(await store.claim(paused, attempt("a2"), MONTH, 1000)).toBe(false);
	});

	itMongo("only one process takes over a top-up left open", async () => {
		const started = await running();
		const taken = await Promise.all(
			Array.from({ length: 5 }, () => store.takeOver(ACCOUNT, started, LATER))
		);
		expect(taken.filter(Boolean)).toHaveLength(1);
		// The first holder has lost it.
		expect(await store.saveOrder(ACCOUNT, started, "order-1")).toBe(false);
		expect(await store.release(ACCOUNT, started, null)).toBe(false);
	});

	itMongo("an order is not kept once the consent ended", async () => {
		const started = await running();
		await store.saveSettings(ACCOUNT, OFF);
		expect(await store.saveOrder(ACCOUNT, started, "order-1")).toBe(false);
		// On again is a new consent, not the one of this top-up.
		await store.saveSettings(ACCOUNT, { ...SETTINGS, consentAt: LATER });
		expect(await store.saveOrder(ACCOUNT, started, "order-1")).toBe(false);
	});

	itMongo("a refund pauses only what was agreed before it", async () => {
		const started = await running();
		await store.pause(ACCOUNT, "payment_refunded", new Date(0));
		expect((await read()).pausedReason).toBeNull();
		await store.pause(ACCOUNT, "payment_refunded", LATER);
		expect((await read()).pausedReason).toBe("payment_refunded");
		expect(await store.saveOrder(ACCOUNT, started, "order-1")).toBe(false);
		await store.saveSettings(ACCOUNT, OFF);
		await store.pause(ACCOUNT, "payment_refunded", LATER);
		expect((await read()).pausedReason).toBeNull();
	});
});
