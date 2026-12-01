import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { AiDailySpend } from "@alchemy/db/models/ai-daily-spend.model";
import { CreditWallet } from "@alchemy/db/models/credit-wallet.model";

import { MongoDailySpendStore } from "../src/credits/daily-spend-store-mongo";
import { MongoWalletStore } from "../src/credits/wallet-store-mongo";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * The MongoDB stores of the credits wallet (30 Nov 2026): each spend is
 * one conditional write, so concurrent requests cannot take more than the
 * cached Polar balance (wallet) or the site's daily cap (AI daily spend).
 * Needs MongoDB (skipped without it).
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
		await Promise.all([
			CreditWallet.deleteMany({}),
			AiDailySpend.deleteMany({}),
		]);
	}
});

const ACCOUNT = "user-1";
const NOW = new Date("2026-12-01T10:00:00.000Z");
const MINUTE = 60_000;
const FRESH_SINCE = new Date(NOW.getTime() - 10 * MINUTE);

function at(minutes: number): Date {
	return new Date(NOW.getTime() + minutes * MINUTE);
}

function charge(id: string, amount: number) {
	return {
		amount,
		at: NOW,
		id,
		kind: "ai" as const,
		label: "AI assistant",
		serverId: null,
	};
}

describe("MongoWalletStore", () => {
	itMongo(
		"concurrent holds never take more than the cached balance",
		async () => {
			const store = new MongoWalletStore();
			await store.saveBalance(ACCOUNT, 35_000, NOW, at(-2));
			const results = await Promise.all(
				Array.from({ length: 10 }, (_, index) =>
					store.reserve(
						ACCOUNT,
						{ amount: 10_000, at: NOW, id: `h${index}` },
						FRESH_SINCE
					)
				)
			);
			expect(results.filter(Boolean)).toHaveLength(3);
			expect((await store.get(ACCOUNT))?.holds).toHaveLength(3);
		}
	);

	itMongo(
		"refuses on a stale cache, a negative balance or an unknown wallet",
		async () => {
			const store = new MongoWalletStore();
			const hold = { amount: 1, at: NOW, id: "h" };
			expect(await store.reserve(ACCOUNT, hold, FRESH_SINCE)).toBe(false);
			await store.saveBalance(ACCOUNT, 5000, at(-11), at(-13));
			expect(await store.reserve(ACCOUNT, hold, FRESH_SINCE)).toBe(false);
			await store.saveBalance(ACCOUNT, -1, NOW, at(-2));
			expect(await store.reserve(ACCOUNT, hold, FRESH_SINCE)).toBe(false);
			await store.saveBalance(ACCOUNT, 5000, at(1), at(-1));
			expect(await store.reserve(ACCOUNT, hold, FRESH_SINCE)).toBe(true);
		}
	);

	itMongo(
		"settle records a charge once and always releases the hold",
		async () => {
			const store = new MongoWalletStore();
			await store.saveBalance(ACCOUNT, 50_000, NOW, at(-2));
			for (const id of ["h1", "h2"]) {
				await store.reserve(
					ACCOUNT,
					{ amount: 10_000, at: NOW, id },
					FRESH_SINCE
				);
			}
			await store.settle(ACCOUNT, "h1", charge("ai:1", 600));
			await store.settle(ACCOUNT, "h2", charge("ai:1", 600));
			const record = await store.get(ACCOUNT);
			expect(record?.holds).toEqual([]);
			expect(record?.outbox.map((entry) => entry.id)).toEqual(["ai:1"]);
			expect(record?.recent.map((entry) => entry.id)).toEqual(["ai:1"]);
		}
	);

	itMongo(
		"debit charges once per id and refuses past the spendable amount",
		async () => {
			const store = new MongoWalletStore();
			await store.saveBalance(ACCOUNT, 10_000, NOW, at(-2));
			expect(await store.debit(ACCOUNT, charge("c1", 6000), FRESH_SINCE)).toBe(
				"charged"
			);
			expect(await store.debit(ACCOUNT, charge("c1", 6000), FRESH_SINCE)).toBe(
				"duplicate"
			);
			expect(await store.debit(ACCOUNT, charge("c2", 6000), FRESH_SINCE)).toBe(
				"refused"
			);
			expect(await store.debit(ACCOUNT, charge("c3", 4000), FRESH_SINCE)).toBe(
				"charged"
			);
			// Polar counted both charges: the ids still guard a retried key.
			await store.markSent(ACCOUNT, ["c1", "c3"], NOW);
			await store.saveBalance(ACCOUNT, 10_000, at(5), at(3));
			const record = await store.get(ACCOUNT);
			expect(record?.outbox).toEqual([]);
			expect(record?.debitIds).toEqual(["c1", "c3"]);
			expect(await store.debit(ACCOUNT, charge("c1", 6000), FRESH_SINCE)).toBe(
				"duplicate"
			);
		}
	);

	itMongo(
		"a refresh replaces the balance, ignores an older read and drops counted charges",
		async () => {
			const store = new MongoWalletStore();
			await store.saveBalance(ACCOUNT, 10_000, NOW, at(-2));
			await store.debit(ACCOUNT, charge("c1", 1000), FRESH_SINCE);
			await store.debit(ACCOUNT, charge("c2", 1000), FRESH_SINCE);
			await store.markSent(ACCOUNT, ["c1"], NOW);
			await store.saveBalance(ACCOUNT, 1, at(-1), at(-3));
			expect((await store.get(ACCOUNT))?.balanceMc).toBe(10_000);
			await store.saveBalance(ACCOUNT, 9000, at(3), at(1));
			const record = await store.get(ACCOUNT);
			expect(record?.balanceMc).toBe(9000);
			expect(record?.refreshedAt).toEqual(at(3));
			expect(record?.outbox.map((entry) => entry.id)).toEqual(["c2"]);
			expect(record?.recent.map((entry) => entry.id)).toEqual(["c1", "c2"]);
		}
	);

	itMongo(
		"the outbox lists due charges oldest first and keeps failures out until their backoff",
		async () => {
			const store = new MongoWalletStore();
			await store.saveBalance(ACCOUNT, 10_000, NOW, at(-2));
			await store.saveBalance("user-2", 10_000, NOW, at(-2));
			await store.debit(
				"user-2",
				{ ...charge("b", 1000), at: at(1) },
				FRESH_SINCE
			);
			await store.debit(ACCOUNT, charge("a", 1000), FRESH_SINCE);
			await store.debit(
				ACCOUNT,
				{ ...charge("c", 1000), at: at(2) },
				FRESH_SINCE
			);
			expect(
				(await store.dueCharges(at(3), 10)).map((due) => [
					due.accountId,
					due.charge.id,
				])
			).toEqual([
				[ACCOUNT, "a"],
				["user-2", "b"],
				[ACCOUNT, "c"],
			]);
			await store.markFailed(ACCOUNT, "a", "HTTP 503", at(10));
			await store.markSent(ACCOUNT, ["c"], at(3));
			expect(
				(await store.dueCharges(at(3), 10)).map((due) => due.charge.id)
			).toEqual(["b"]);
			const later = await store.dueCharges(at(10), 10);
			expect(later.map((entry) => entry.charge.id)).toEqual(["a", "b"]);
			expect(later[0]?.charge).toMatchObject({
				attempts: 1,
				lastError: "HTTP 503",
			});
			await store.dropCharge(ACCOUNT, "a");
			expect(
				(await store.get(ACCOUNT))?.outbox.map((entry) => entry.id)
			).toEqual(["c"]);
		}
	);

	itMongo("expired holds are dropped", async () => {
		const store = new MongoWalletStore();
		await store.saveBalance(ACCOUNT, 10_000, NOW, at(-2));
		await store.reserve(
			ACCOUNT,
			{ amount: 1, at: at(-20), id: "old" },
			at(-30)
		);
		await store.reserve(
			ACCOUNT,
			{ amount: 1, at: NOW, id: "new" },
			FRESH_SINCE
		);
		await store.dropExpiredHolds(ACCOUNT, at(-15));
		expect((await store.get(ACCOUNT))?.holds.map((hold) => hold.id)).toEqual([
			"new",
		]);
	});
});

describe("MongoDailySpendStore", () => {
	const DAY = "2026-12-01";

	itMongo("concurrent holds never pass the cap", async () => {
		const store = new MongoDailySpendStore();
		const results = await Promise.all(
			Array.from({ length: 25 }, (_, index) =>
				store.reserve(
					DAY,
					{ amount: 50_000, at: NOW, id: `h${index}` },
					1_000_000
				)
			)
		);
		expect(results.filter(Boolean)).toHaveLength(20);
	});

	itMongo("settle replaces a hold with the real cost", async () => {
		const store = new MongoDailySpendStore();
		await store.reserve(DAY, { amount: 50_000, at: NOW, id: "h1" }, 60_000);
		expect(
			await store.reserve(DAY, { amount: 50_000, at: NOW, id: "h2" }, 60_000)
		).toBe(false);
		await store.settle(DAY, "h1", 3000);
		expect(await store.get(DAY)).toMatchObject({
			holds: [],
			spentMicroUsd: 3000,
		});
		expect(
			await store.reserve(DAY, { amount: 50_000, at: NOW, id: "h2" }, 60_000)
		).toBe(true);
	});

	itMongo("only one caller marks the day alerted", async () => {
		const store = new MongoDailySpendStore();
		const results = await Promise.all(
			Array.from({ length: 5 }, () => store.markAlerted(DAY, NOW))
		);
		expect(results.filter(Boolean)).toHaveLength(1);
	});
});
