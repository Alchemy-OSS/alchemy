import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
} from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PriceBookVersion } from "@alchemy/db/models/price-book.model";
import { PriceNotice } from "@alchemy/db/models/price-notice.model";
import { PriceSnapshot } from "@alchemy/db/models/price-snapshot.model";
import { SEED_PRICE_BOOK } from "@alchemy/shared/price-book";
import { evaluatePriceWatch } from "@alchemy/shared/price-watch/evaluate";
import { pricingBody } from "@alchemy/shared/price-watch/fixtures";
import {
	installSalePauses,
	NO_SALE_PAUSES,
	SALE_PAUSED_CODE,
} from "@alchemy/shared/sale-pauses";
import mongoose from "mongoose";

import { watchStateOf } from "../src/price-watch/job";
import { mongoNoticeStore } from "../src/price-watch/notice-store";
import {
	type BookRecord,
	mongoPriceWatchStore,
} from "../src/price-watch/store";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Price watch on MongoDB: the stores the job runs on, and the 409
 * `sale_paused` of every purchase path through the real routes (create,
 * checkout, plan change, add-on switch) while existing servers keep
 * working. Needs MongoDB (skipped without it, fails with REQUIRE_MONGO=1).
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
			PriceBookVersion.deleteMany({}),
			PriceNotice.deleteMany({}),
			PriceSnapshot.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

afterEach(() => {
	installSalePauses(NO_SALE_PAUSES);
});

const itMongo = mongoTest(() => mongo);
const T0 = new Date("2026-12-01T00:00:00.000Z");

const version = (
	number: number,
	status: BookRecord["polar"]["status"]
): BookRecord => ({
	book: {
		...structuredClone(SEED_PRICE_BOOK),
		publishedAt: new Date(T0.getTime() + number * 60_000).toISOString(),
		version: number,
	},
	changes: [],
	noticesCreatedAt: null,
	noticesSent: 0,
	polar: {
		attemptedAt: null,
		attempts: 0,
		lastError: null,
		status,
		syncedAt: status === "live" ? T0 : null,
	},
});

describe("price watch stores (mongo)", () => {
	itMongo(
		"keeps versions: live, pending above it, superseded, awaiting notices",
		async () => {
			const store = mongoPriceWatchStore;
			expect(await store.publishBook(version(1, "live"))).toBe(true);
			expect(await store.publishBook(version(1, "live"))).toBe(false);
			await store.publishBook(version(2, "pending"));
			await store.publishBook(version(3, "pending"));
			expect((await store.liveBook())?.book.version).toBe(1);
			expect((await store.pendingBook())?.book.version).toBe(3);

			await store.updateBook(3, {
				polar: { ...version(3, "live").polar, attempts: 2 },
			});
			await store.supersedePending(3);
			expect((await store.liveBook())?.book.version).toBe(3);
			expect((await store.liveBefore(3))?.book.version).toBe(1);
			expect(await store.pendingBook()).toBeNull();
			expect(
				(await store.books(10)).map((record) => record.polar.status)
			).toEqual(["live", "superseded", "live"]);
			expect(
				(await store.awaitingNotices()).map((record) => record.book.version)
			).toEqual([1, 3]);
			await store.updateBook(1, { noticesCreatedAt: T0, noticesSent: 4 });
			expect(
				(await store.awaitingNotices()).map((record) => record.book.version)
			).toEqual([3]);
		}
	);

	itMongo(
		"stores a run's snapshot and reads its state back for the next run",
		async () => {
			const evaluation = evaluatePriceWatch({
				book: SEED_PRICE_BOOK,
				ecb: { ok: true, value: { date: "2026-11-30", rate: 1.09 } },
				hetzner: { ok: true, value: pricingBody() },
				now: T0,
				previous: null,
			});
			await mongoPriceWatchStore.saveSnapshot({
				at: T0,
				bookVersion: 0,
				changes: evaluation.changes,
				fetchError: null,
				fetched: evaluation.fetched,
				fx: { ...evaluation.fx },
				items: evaluation.items,
				paused: evaluation.paused,
				problems: evaluation.problems,
				publishedVersion: null,
				ranAt: T0,
				state: evaluation.state,
				status: evaluation.status,
			});
			const latest = await mongoPriceWatchStore.latestSnapshot();
			expect(latest?.items).toHaveLength(evaluation.items.length);
			expect(watchStateOf(latest)).toEqual(evaluation.state);
		}
	);

	itMongo(
		"keeps one notice per subscription and version, and finds the due ones",
		async () => {
			const notice = {
				bookVersion: 1,
				lines: [],
				productKey: "plan:spark",
				serverId: "srv1",
				subscriptionId: "sub_1",
				userId: "user1",
			};
			expect(await mongoNoticeStore.insert(notice, T0)).toBe(true);
			expect(await mongoNoticeStore.insert(notice, T0)).toBe(false);
			const [pending] = await mongoNoticeStore.due(T0);
			expect(pending?.status).toBe("pending");
			await mongoNoticeStore.update(pending?.id ?? "", {
				effectiveAt: new Date("2027-02-01T00:00:00.000Z"),
				status: "notified",
			});
			// Notified: due only within a month and a day of its date.
			expect(await mongoNoticeStore.due(T0)).toEqual([]);
			expect(
				await mongoNoticeStore.due(new Date("2027-01-01T00:00:00.000Z"))
			).toHaveLength(1);
			expect(await mongoNoticeStore.counts()).toEqual({ notified: 1 });
			expect(await mongoNoticeStore.open("sub_1")).toHaveLength(1);
		}
	);
});

const BLAZE_PAUSED = { addons: [], plans: [{ planId: "blaze", zone: "eu" }] };
const STATIC_IP_PAUSED = { addons: ["static-ip"], plans: [] };

async function expectSalePaused(response: Response): Promise<void> {
	expect(response.status).toBe(409);
	const body = (await response.json()) as { error: { code: string } };
	expect(body.error.code).toBe(SALE_PAUSED_CODE);
}

describe("sale pauses on every purchase path (mongo)", () => {
	itMongo("refuses creating a server of a paused plan", async () => {
		installSalePauses(BLAZE_PAUSED);
		const t = createTestApp();
		const owner = await createUser("owner");
		await expectSalePaused(
			await t.request(owner, "POST", "/api/servers", {
				gameId: "cs2",
				location: "hel1",
				name: "Frags",
				planId: "blaze",
				variables: {},
			})
		);
		expect(await GameServer.countDocuments({}).exec()).toBe(0);
	});

	itMongo(
		"refuses reopening the checkout of a paused plan before any Polar call",
		async () => {
			installSalePauses(BLAZE_PAUSED);
			const t = createTestApp({
				billingMode: "subscription",
				polar: {} as PolarClient,
				products: { blaze: "prod_blaze" },
			});
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id, {
				billing: { mode: "subscription" },
				planId: "blaze",
				status: "pending_payment",
			});
			await expectSalePaused(
				await t.request(
					owner,
					"POST",
					`/api/servers/${server._id}/checkout`,
					{}
				)
			);
		}
	);

	itMongo(
		"refuses a plan change into a paused plan and leaves the server as it was",
		async () => {
			installSalePauses(BLAZE_PAUSED);
			const t = createTestApp();
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id);
			await expectSalePaused(
				await t.request(owner, "POST", `/api/servers/${server._id}/plan`, {
					planId: "blaze",
				})
			);
			expect(
				(await GameServer.findById(server._id).lean().exec())?.planId
			).toBe("ember");
		}
	);

	itMongo(
		"refuses switching on a paused add-on through both routes",
		async () => {
			installSalePauses(STATIC_IP_PAUSED);
			const t = createTestApp({ config: { stableIp: true } });
			const owner = await createUser("owner");
			// The add-on is off: a server without the stored flag predates v5
			// and keeps its Static IP, so switching it on would buy nothing.
			const server = await createGameServer(owner.id, { staticIp: false });
			await expectSalePaused(
				await t.request(
					owner,
					"POST",
					`/api/servers/${server._id}/addons/static-ip`,
					{}
				)
			);
			await expectSalePaused(
				await t.request(owner, "PATCH", `/api/servers/${server._id}`, {
					staticIp: true,
				})
			);
		}
	);

	itMongo("keeps existing servers of a paused plan working", async () => {
		installSalePauses(BLAZE_PAUSED);
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, { planId: "blaze" });
		const renamed = await t.request(
			owner,
			"PATCH",
			`/api/servers/${server._id}`,
			{
				name: "Renamed",
			}
		);
		expect(renamed.status).toBe(200);
	});
});
