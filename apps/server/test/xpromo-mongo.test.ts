import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { XpromoClick } from "@alchemy/db/models/xpromo-click.model";
import type {
	XpromoClickTotalsResponse,
	XpromoResponse,
} from "@alchemy/shared/xpromo";
import mongoose from "mongoose";

import {
	recordXpromoClick,
	utcDay,
	xpromoClickTotals,
} from "../src/services/xpromo";
import { createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/** Renown cross-promo with MongoDB: the click counters and the routes. */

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
			XpromoClick.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

const json = async <T>(response: Response): Promise<T> =>
	(await response.json()) as T;

/** Renown unreachable: the routes serve the bundled calendar. */
const offline = (() =>
	Promise.reject(new Error("offline"))) as unknown as typeof fetch;

describe("click counters", () => {
	itMongo(
		"increments one counter per UTC day, surface and campaign",
		async () => {
			const day = new Date("2026-12-02T23:59:00Z");
			const input = {
				campaign: "smissmas-2026",
				surface: "alchemy-dashboard-banner",
			} as const;
			await recordXpromoClick(input, day);
			await recordXpromoClick(input, day);
			await recordXpromoClick(input, new Date("2026-12-03T00:01:00Z"));
			await recordXpromoClick(
				{ campaign: "smissmas-2026", surface: "alchemy-tf2-panel" },
				day
			);
			const rows = await XpromoClick.find({})
				.sort({ day: 1, surface: 1 })
				.lean();
			expect(
				rows.map(({ campaign, count, day: d, surface }) => ({
					campaign,
					count,
					day: d,
					surface,
				}))
			).toEqual([
				{
					campaign: "smissmas-2026",
					count: 2,
					day: "2026-12-02",
					surface: "alchemy-dashboard-banner",
				},
				{
					campaign: "smissmas-2026",
					count: 1,
					day: "2026-12-02",
					surface: "alchemy-tf2-panel",
				},
				{
					campaign: "smissmas-2026",
					count: 1,
					day: "2026-12-03",
					surface: "alchemy-dashboard-banner",
				},
			]);
			// Nothing about the visitor: only the key, the count and a timestamp.
			for (const row of rows) {
				expect(Object.keys(row).sort()).toEqual([
					"_id",
					"campaign",
					"count",
					"day",
					"surface",
					"updatedAt",
				]);
			}
			const totals = await xpromoClickTotals(
				2,
				new Date("2026-12-03T12:00:00Z")
			);
			expect(totals.since).toBe("2026-12-02");
			expect(totals.days.map((row) => row.day)).toEqual([
				"2026-12-03",
				"2026-12-02",
				"2026-12-02",
			]);
			expect(totals.totals[0]).toEqual({
				campaign: "smissmas-2026",
				count: 3,
				surface: "alchemy-dashboard-banner",
			});
			expect(
				(await xpromoClickTotals(1, new Date("2026-12-03T12:00:00Z"))).totals
			).toEqual([
				{
					campaign: "smissmas-2026",
					count: 1,
					surface: "alchemy-dashboard-banner",
				},
			]);
		}
	);

	itMongo(
		"GET /api/xpromo needs a session and an Alchemy surface",
		async () => {
			const { request } = createTestApp({ fetch: offline });
			const user = await createUser("promo-viewer");
			expect(
				(await request(null, "GET", "/api/xpromo?surface=alchemy-tf2-wizard"))
					.status
			).toBe(401);
			const ok = await request(
				user,
				"GET",
				"/api/xpromo?surface=alchemy-tf2-wizard"
			);
			expect(ok.status).toBe(200);
			const body = await json<XpromoResponse>(ok);
			expect(body.source).toBe("bundled");
			expect(body.promo?.surface).toBe("alchemy-tf2-wizard");
			expect(body.promo?.url).toStartWith("https://renown.tf/");
			for (const surface of ["renown-banner", "nope", ""]) {
				expect(
					(await request(user, "GET", `/api/xpromo?surface=${surface}`)).status
				).toBe(400);
			}
		}
	);

	itMongo(
		"POST /api/xpromo/clicks validates, counts and rate limits",
		async () => {
			const { request } = createTestApp({ fetch: offline });
			const user = await createUser("promo-clicker");
			const click = { campaign: "evergreen", surface: "alchemy-tf2-panel" };
			expect(
				(await request(null, "POST", "/api/xpromo/clicks", click)).status
			).toBe(401);
			for (const bad of [
				{ campaign: "evergreen", surface: "renown-footer" },
				{ campaign: "unknown-campaign", surface: "alchemy-tf2-panel" },
				{ surface: "alchemy-tf2-panel" },
			]) {
				expect(
					(await request(user, "POST", "/api/xpromo/clicks", bad)).status
				).toBe(400);
			}
			expect(await XpromoClick.countDocuments({})).toBe(0);
			const ok = await request(user, "POST", "/api/xpromo/clicks", click);
			expect(ok.status).toBe(200);
			expect(await json(ok)).toEqual({ ok: true });
			const row = await XpromoClick.findOne({}).lean();
			expect(row).toMatchObject({
				...click,
				count: 1,
				day: utcDay(new Date()),
			});
			expect(JSON.stringify(row)).not.toContain(user.id);
			// 20 requests per user and minute, refused ones included: the 3 bad
			// bodies and this click used 4, so 16 more pass and the next is refused.
			for (let index = 0; index < 16; index += 1) {
				expect(
					(await request(user, "POST", "/api/xpromo/clicks", click)).status
				).toBe(200);
			}
			const limited = await request(user, "POST", "/api/xpromo/clicks", click);
			expect(limited.status).toBe(429);
			expect((await XpromoClick.findOne({}).lean())?.count).toBe(17);
		}
	);

	itMongo("operators read the totals; everyone else gets 404", async () => {
		const { request } = createTestApp({
			config: { adminEmails: new Set(["ops@example.test"]) },
			fetch: offline,
		});
		const operator = await createUser("ops", { email: "ops@example.test" });
		const user = await createUser("someone");
		await recordXpromoClick({
			campaign: "evergreen",
			surface: "alchemy-tf2-wizard",
		});
		expect(
			(await request(user, "GET", "/api/admin/xpromo/clicks")).status
		).toBe(404);
		const response = await request(
			operator,
			"GET",
			"/api/admin/xpromo/clicks?days=7"
		);
		expect(response.status).toBe(200);
		const body = await json<XpromoClickTotalsResponse>(response);
		expect(body.totals).toEqual([
			{ campaign: "evergreen", count: 1, surface: "alchemy-tf2-wizard" },
		]);
		expect(
			(await request(operator, "GET", "/api/admin/xpromo/clicks?days=0")).status
		).toBe(400);
	});
});
