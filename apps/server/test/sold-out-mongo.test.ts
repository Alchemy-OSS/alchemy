import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
} from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { planPricesIn } from "@alchemy/shared/location-prices";
import { PLANS } from "@alchemy/shared/plans";
import { installSalePauses, NO_SALE_PAUSES } from "@alchemy/shared/sale-pauses";
import mongoose from "mongoose";

import { createTestApp, createUser, testConfig } from "./helpers/app";
import { hetznerFetch } from "./helpers/hetzner-fetch";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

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
			mongoose.connection.collection("user").deleteMany({}),
			mongoose.connection.collection("session").deleteMany({}),
		]);
	}
});

afterEach(() => {
	installSalePauses(NO_SALE_PAUSES);
});

const itMongo = mongoTest(() => mongo);

const CREATE = {
	acceptEula: true,
	gameId: "minecraft-java",
	location: "fsn1",
	name: "Castle",
	planId: "ember",
} as const;

interface Refusal {
	error: { code: string; details?: Record<string, unknown> };
}

const priced = (
	kind: "next_plan_here" | "same_plan_elsewhere",
	planId: "blaze" | "colossus" | "ember",
	location: "fsn1" | "hel1" | "nbg1"
) => ({
	kind,
	location,
	planId,
	priceHourlyCents: planPricesIn(PLANS[planId], location).priceHourlyCents,
	priceMonthlyCents: planPricesIn(PLANS[planId], location).priceMonthlyCents,
});

/** Live stock: ember only in hel1 (closed sin has it too), blaze in fsn1. */
const STOCK: Record<string, Record<string, boolean>> = {
	[PLANS.blaze.hetznerServerType]: { fsn1: true, nbg1: false },
	[PLANS.ember.hetznerServerType]: {
		fsn1: false,
		hel1: true,
		nbg1: false,
		sin: true,
	},
};

describe("sold out: the 409 lists what is in stock instead", () => {
	itMongo(
		"same plan in the nearest open region, then the next plan up here, each with its price; picking one deploys",
		async () => {
			const app = createTestApp({
				config: { hcloudToken: "token" },
				hetznerFetch: hetznerFetch(STOCK),
			});
			const owner = await createUser("sold-out");
			const refused = await app.request(owner, "POST", "/api/servers", CREATE);
			expect(refused.status).toBe(409);
			const { error } = (await refused.json()) as Refusal;
			expect(error.code).toBe("capacity_unavailable");
			expect(error.details).toEqual({
				alternatives: [
					priced("same_plan_elsewhere", "ember", "hel1"),
					priced("next_plan_here", "blaze", "fsn1"),
				],
				location: "fsn1",
				planId: "ember",
				reason: "sold_out",
			});
			const bigger = await app.request(owner, "POST", "/api/servers", {
				...CREATE,
				planId: "blaze",
			});
			expect(bigger.status).toBe(201);
			const elsewhere = await app.request(owner, "POST", "/api/servers", {
				...CREATE,
				location: "hel1",
				name: "Elsewhere",
			});
			expect(elsewhere.status).toBe(201);
			expect(await GameServer.countDocuments({})).toBe(2);
		}
	);

	itMongo(
		"plans the price watch paused are left out; closed regions keep their own refusal",
		async () => {
			installSalePauses({
				addons: [],
				plans: [{ planId: "blaze", zone: "eu" }],
			});
			const app = createTestApp({
				config: { hcloudToken: "token" },
				hetznerFetch: hetznerFetch(STOCK),
			});
			const owner = await createUser("paused");
			const refused = await app.request(owner, "POST", "/api/servers", CREATE);
			expect(refused.status).toBe(409);
			const { error } = (await refused.json()) as Refusal;
			expect(error.details?.alternatives).toEqual([
				priced("same_plan_elsewhere", "ember", "hel1"),
			]);
			const closed = await app.request(owner, "POST", "/api/servers", {
				...CREATE,
				location: "sin",
			});
			expect(closed.status).toBe(409);
			const closedError = ((await closed.json()) as Refusal).error;
			expect(closedError.details).toEqual({
				location: "sin",
				planId: "ember",
				reason: "region_closed",
			});
		}
	);

	itMongo(
		"E2E_SOLD_OUT makes a pair sold out on the static stock of the dev stack",
		async () => {
			const app = createTestApp({
				config: {
					e2e: {
						...testConfig().e2e,
						soldOut: [{ location: "fsn1", planId: "ember" }],
					},
				},
			});
			const owner = await createUser("seam");
			const availability = (await (
				await app.request(null, "GET", "/api/plans/availability")
			).json()) as { plans: Record<string, string[]>; source: string };
			expect(availability.source).toBe("static");
			expect(availability.plans.ember).not.toContain("fsn1");
			const refused = await app.request(owner, "POST", "/api/servers", CREATE);
			expect(refused.status).toBe(409);
			const { error } = (await refused.json()) as Refusal;
			expect(error.details?.alternatives).toEqual([
				priced("same_plan_elsewhere", "ember", "nbg1"),
				priced("next_plan_here", "blaze", "fsn1"),
			]);
		}
	);
});
