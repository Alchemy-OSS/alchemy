import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	ADDON_CATALOG,
	type AddonCatalogEntryDto,
} from "@alchemy/shared/addon-catalog";
import { API_ROUTES, toHonoPath } from "@alchemy/shared/openapi";
import { gateOpen } from "@alchemy/shared/release";
import mongoose from "mongoose";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Unfinished features stay hidden (`@alchemy/shared/release`): by default
 * their routes answer 404 like an unknown route, and neither the catalog
 * nor the OpenAPI document names a planned add-on or paying with credits.
 * Opening the gate (`AppDeps.released`) mounts the same routes again.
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
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);
const OPS_EMAIL = "ops@example.test";
const ORIGIN = { origin: "https://app.test" };

const PLANNED_IDS = ADDON_CATALOG.filter(
	(entry) => entry.status === "planned"
).map((entry) => entry.id);

/** Every gated route, as an owner (or the operator for admin routes) calls it. */
function gatedCalls(serverId: string): [string, string, unknown?][] {
	const databases = `/api/servers/${serverId}/databases`;
	const customImage = `/api/servers/${serverId}/custom-image`;
	const fastDl = `/api/servers/${serverId}/fastdl`;
	const planStorage = `/api/servers/${serverId}/plan-storage`;
	return [
		["GET", "/api/account/addons/priority-support"],
		["PUT", "/api/account/addons/priority-support", { payWith: "plan" }],
		["DELETE", "/api/account/addons/priority-support"],
		["GET", "/api/admin/priority-support"],
		["GET", "/api/wallet"],
		["GET", "/api/wallet/charges"],
		["GET", "/api/wallet/packs"],
		["POST", "/api/wallet/checkout", { packId: "pack-1000" }],
		["GET", "/api/wallet/auto-top-up"],
		["PUT", "/api/wallet/auto-top-up", { enabled: false }],
		["GET", databases],
		["POST", databases, { engine: "mysql", name: "luckperms" }],
		["GET", `${databases}/db1`],
		["PATCH", `${databases}/db1`, { allowList: [] }],
		["DELETE", `${databases}/db1`],
		["POST", `${databases}/db1/rotate-password`],
		["POST", `${databases}/db1/load-dump`],
		["PATCH", `/api/servers/${serverId}/backup-storage/quantity`, { gb: 5 }],
		["GET", customImage],
		["PUT", customImage, { image: "owner/name:1" }],
		["DELETE", customImage],
		["POST", "/api/servers/custom-image", { name: "Own game" }],
		["GET", fastDl],
		["PUT", fastDl, { enabled: true }],
		["POST", `${fastDl}/sync`],
		["GET", planStorage],
		["POST", `${planStorage}/quote`, { storageGb: 10 }],
		["PUT", planStorage, { acceptedDueNowCents: 0, storageGb: 10 }],
		["GET", `/fastdl/${"a".repeat(32)}/maps/cp_example.bsp.bz2`],
	];
}

async function operatorWithServer() {
	const owner = await createUser("ops", { email: OPS_EMAIL });
	const server = await createGameServer(owner.id, { planId: "spark" });
	return { owner, serverId: server._id.toString() };
}

describe("hidden features", () => {
	test("by default no gated route is mounted and every other registry route is", () => {
		const { app } = createTestApp();
		const mounted = new Set(
			app.routes
				.filter((r) => r.method !== "ALL")
				.map((r) => `${r.method} ${r.path}`)
		);
		const key = (r: (typeof API_ROUTES)[number]) =>
			`${r.method} ${toHonoPath(r.path)}`;
		const open = API_ROUTES.filter((r) => gateOpen(r.release)).map(key);
		const gated = API_ROUTES.filter((r) => !gateOpen(r.release)).map(key);
		expect(gated.filter((r) => mounted.has(r))).toEqual([]);
		expect(open.filter((r) => !mounted.has(r))).toEqual([]);
	});

	itMongo("every gated route answers 404 by default", async () => {
		const t = createTestApp({
			config: { adminEmails: new Set([OPS_EMAIL]) },
		});
		const { owner, serverId } = await operatorWithServer();
		for (const [method, path, body] of gatedCalls(serverId)) {
			const response = await t.request(owner, method, path, body, ORIGIN);
			expect({ method, path, status: response.status }).toEqual({
				method,
				path,
				status: 404,
			});
			const { error } = (await response.json()) as { error: { code: string } };
			expect(error.code).toBe("not_found");
		}
	});

	itMongo("opening the gate mounts the same routes again", async () => {
		const t = createTestApp({
			config: { adminEmails: new Set([OPS_EMAIL]) },
			released: () => true,
		});
		const { owner, serverId } = await operatorWithServer();
		const reads: [string, string][] = [
			["GET", "/api/account/addons/priority-support"],
			["GET", "/api/admin/priority-support"],
			["GET", `/api/servers/${serverId}/databases`],
		];
		for (const [method, path] of reads) {
			const response = await t.request(owner, method, path);
			expect({ path, status: response.status }).not.toEqual({
				path,
				status: 404,
			});
		}
	});

	itMongo(
		"the catalog and the OpenAPI document name no planned add-on and no credits",
		async () => {
			const t = createTestApp();
			const catalog = (await (
				await t.request(null, "GET", "/api/catalog")
			).json()) as { addonCatalog?: AddonCatalogEntryDto[] };
			const entries = catalog.addonCatalog ?? [];
			expect(entries.length).toBeGreaterThan(0);
			for (const entry of entries) {
				expect(PLANNED_IDS).not.toContain(entry.id);
				expect(entry.payWith).not.toContain("credits");
				expect(entry.creditsMonthly).toBeUndefined();
			}
			const document = await (
				await t.request(null, "GET", "/api/openapi.json")
			).text();
			for (const fragment of [
				"/api/wallet",
				"priority-support",
				"/databases",
				"backup-storage/quantity",
				"/custom-image",
				"/fastdl",
				"/plan-storage",
			]) {
				expect(document).not.toContain(fragment);
			}
		}
	);
});
