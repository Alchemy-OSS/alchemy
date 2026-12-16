import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";

import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PrioritySupportAddon as AccountAddon } from "@alchemy/db/models/priority-support-addon.model";
import { getCatalogEntry } from "@alchemy/shared/addon-catalog";
import type { FleetResponse } from "@alchemy/shared/fleet";
import {
	isPriorityMarked,
	PRIORITY_SUPPORT_ADDON_ID,
	type PriorityAccountsResponse,
	type PrioritySupportDto,
} from "@alchemy/shared/priority-support";
import mongoose from "mongoose";

import { mongoUnpaidInvoices } from "../src/billing/account-unpaid";
import { errorBody, toApiHttpError } from "../src/lib/errors";
import { createPrioritySupportRoutes } from "../src/routes/priority-support";
import {
	type AccountAddonRecord,
	MongoAccountAddonStore,
} from "../src/services/account-addons";
import {
	accountIsTrialOnly,
	PrioritySupportService,
} from "../src/services/priority-support";
import {
	createGameServer,
	createTestApp,
	createUser,
	TEST_USER_HEADER,
	type TestUser,
} from "./helpers/app";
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
			AccountAddon.deleteMany({}),
			GameServer.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);
const ROUTE = "/api/account/addons/priority-support";
const OPS_EMAIL = "ops@example.test";
/** State-changing requests through the app need an allowed origin (CSRF). */
const ORIGIN = { origin: "https://app.test" };

/** A user id and the stored state the mark is read from. */
type MarkCase = [string, Pick<AccountAddonRecord, "paidUntil" | "status">];

const json = async <T>(response: Response): Promise<T> =>
	(await response.json()) as T;

/**
 * The app with the add-on's routes mounted (its release gate opened; hidden
 * by default, see release-hidden-mongo.test.ts), plus the add-on routes
 * with the catalog entry offered.
 */
function setup(billingMode: "disabled" | "usage" = "disabled") {
	const testApp = createTestApp({
		billingMode,
		config: { adminEmails: new Set([OPS_EMAIL]) },
		released: () => true,
	});
	const offeredRoutes = createPrioritySupportRoutes(
		testApp.deps,
		new PrioritySupportService({
			billingEnabled: billingMode !== "disabled",
			offered: () => true,
			store: new MongoAccountAddonStore(),
		})
	);
	// The app's own error answers (the routes are mounted on their own here).
	offeredRoutes.onError((error, c) => {
		const http = toApiHttpError(error);
		return c.json(errorBody(http.code, http.message), http.status);
	});
	const addon = (user: TestUser, method: string, body?: unknown) => {
		testApp.login(user);
		return offeredRoutes.request(ROUTE, {
			headers: {
				[TEST_USER_HEADER]: user.id,
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			method,
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	};
	return { ...testApp, addon };
}

describe("an account with an unpaid invoice", () => {
	itMongo("cannot switch it on, but can switch it off", async () => {
		const { addon } = setup("usage");
		const owner = await createUser("owes");
		await createGameServer(owner.id, { billing: { mode: "usage" } });
		await mongoUnpaidInvoices.open({
			orderId: "ord_1",
			reason: "void",
			subscriptionId: "sub_usage",
			userId: owner.id,
		});
		const refused = await addon(owner, "PUT", { payWith: "plan" });
		expect(refused.status).toBe(402);
		expect(await json(refused)).toMatchObject({
			error: { code: "payment_required" },
		});
		expect((await addon(owner, "DELETE")).status).toBe(200);
	});

	itMongo("can repeat the request while it is already on", async () => {
		const { addon } = setup("usage");
		const owner = await createUser("owes");
		await createGameServer(owner.id, { billing: { mode: "usage" } });
		await new MongoAccountAddonStore().save({
			addonId: PRIORITY_SUPPORT_ADDON_ID,
			paidUntil: null,
			payWith: "plan",
			since: new Date(),
			status: "on",
			userId: owner.id,
		});
		await mongoUnpaidInvoices.open({
			orderId: "ord_1",
			reason: "void",
			subscriptionId: "sub_usage",
			userId: owner.id,
		});
		const repeated = await addon(owner, "PUT", { payWith: "plan" });
		expect(repeated.status).toBe(200);
		expect(await json(repeated)).toMatchObject({ on: true, payWith: "plan" });
	});
});

describe("priority support mark", () => {
	itMongo(
		"an account that switches it on is marked in the admin lists; one without it never is",
		async () => {
			const { addon, request } = setup();
			const ops = await createUser("ops", { email: OPS_EMAIL });
			const priority = await createUser("priority");
			const plain = await createUser("plain");
			const priorityServer = await createGameServer(priority.id);
			const plainServer = await createGameServer(plain.id);

			const on = await addon(priority, "PUT", { payWith: "plan" });
			expect(on.status).toBe(200);
			expect(await json<PrioritySupportDto>(on)).toMatchObject({
				marked: true,
				on: true,
				payWith: "plan",
			});
			expect(
				await json<PrioritySupportDto>(await addon(plain, "GET"))
			).toMatchObject({ marked: false, on: false, payWith: null });

			const list = await json<PriorityAccountsResponse>(
				await request(ops, "GET", "/api/admin/priority-support")
			);
			expect(list.accounts.map((account) => account.email)).toEqual([
				priority.email,
			]);
			const fleet = await json<FleetResponse>(
				await request(ops, "GET", "/api/admin/fleet")
			);
			const byServer = new Map(
				fleet.agents.map(
					(agent) => [agent.serverId, agent.ownerPriority] as const
				)
			);
			expect(byServer.get(priorityServer._id.toString())).toBe(true);
			expect(byServer.get(plainServer._id.toString())).toBe(false);

			// Customers never see the operators' list.
			expect(
				(await request(plain, "GET", "/api/admin/priority-support")).status
			).toBe(404);

			// Switched off: the mark is gone from both lists.
			expect((await addon(priority, "DELETE")).status).toBe(200);
			const after = await json<PriorityAccountsResponse>(
				await request(ops, "GET", "/api/admin/priority-support")
			);
			expect(after.accounts).toEqual([]);
		}
	);

	itMongo(
		"with billing on, paying with the plan is refused and nothing is stored",
		async () => {
			const { addon } = setup("usage");
			const user = await createUser("billed");
			await createGameServer(user.id);
			const refused = await addon(user, "PUT", { payWith: "plan" });
			expect(refused.status).toBe(503);
			expect(
				(await json<{ error: { code: string } }>(refused)).error.code
			).toBe("addon_billing_unavailable");
			expect(await AccountAddon.countDocuments({})).toBe(0);
		}
	);

	itMongo(
		"the mounted routes follow the catalog and validate the body",
		async () => {
			const { request } = setup();
			const user = await createUser("mounted");
			await createGameServer(user.id);
			const bad = await request(
				user,
				"PUT",
				ROUTE,
				{ payWith: "card" },
				ORIGIN
			);
			expect(bad.status).toBe(400);
			const put = await request(
				user,
				"PUT",
				ROUTE,
				{ payWith: "plan" },
				ORIGIN
			);
			const available =
				getCatalogEntry(PRIORITY_SUPPORT_ADDON_ID)?.status === "available";
			expect(put.status).toBe(available ? 200 : 409);
			expect((await request(null, "GET", ROUTE)).status).toBe(401);
		}
	);

	itMongo("an account with only trial servers cannot buy it", async () => {
		const { addon } = setup();
		const user = await createUser("trialist");
		await createGameServer(user.id, { trial: { active: true } });
		expect(await accountIsTrialOnly(user.id)).toBe(true);
		const refused = await addon(user, "PUT", { payWith: "plan" });
		expect(refused.status).toBe(409);
		expect(await AccountAddon.countDocuments({})).toBe(0);
		await createGameServer(user.id);
		expect(await accountIsTrialOnly(user.id)).toBe(false);
	});

	itMongo(
		"the database filter marks exactly the records the shared rule marks",
		async () => {
			const store = new MongoAccountAddonStore();
			const now = new Date("2027-03-01T00:00:00Z");
			const before = new Date("2027-02-01T00:00:00Z");
			const after = new Date("2027-04-01T00:00:00Z");
			const cases: MarkCase[] = [
				["plan-on", { paidUntil: null, status: "on" }],
				["plan-off", { paidUntil: null, status: "off" }],
				["credits-paid", { paidUntil: after, status: "on" }],
				["credits-lapsed", { paidUntil: before, status: "on" }],
				["credits-stopped-paid", { paidUntil: after, status: "off" }],
				["credits-ends-now", { paidUntil: now, status: "on" }],
			];
			for (const [userId, state] of cases) {
				await store.save({
					addonId: PRIORITY_SUPPORT_ADDON_ID,
					payWith: state.paidUntil ? "credits" : "plan",
					since: before,
					userId,
					...state,
				});
			}
			const marked = await store.markedAmong(
				PRIORITY_SUPPORT_ADDON_ID,
				cases.map(([userId]) => userId),
				now
			);
			const expected = cases
				.filter(([, state]) => isPriorityMarked(state, now))
				.map(([userId]) => userId);
			expect([...marked].sort()).toEqual(expected.sort());
			expect(expected.sort()).toEqual([
				"credits-paid",
				"credits-stopped-paid",
				"plan-on",
			]);
		}
	);
});
