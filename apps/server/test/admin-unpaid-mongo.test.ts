import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { UnpaidInvoice } from "@alchemy/db/models/unpaid-invoice.model";
import type {
	ApiKeyScope,
	CreateApiKeyResponse,
} from "@alchemy/shared/api-keys";
import { PERMISSIONS } from "@alchemy/shared/permissions";
import type { UnpaidAccountsResponse } from "@alchemy/shared/unpaid-accounts";

import { mongoUnpaidInvoices } from "../src/billing/account-unpaid";
import { createTestApp, createUser, type TestUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { OPS_EMAIL } from "./helpers/starts-paused-world";
import { billedApp, polarState, resetPolar } from "./helpers/unpaid-plan-world";

/**
 * #17: an invoice Polar gave up on can no longer be paid, so an operator
 * clears the account's unpaid mark with a reason. Signed-in operators
 * only: customers get 404, every API key 403, the platform token 404.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [ActivityLog, GameServer, ProvisionJob, UnpaidInvoice],
});

beforeEach(resetPolar);

const LIST = "/api/admin/unpaid-accounts";
const clearPath = (userId: string) => `${LIST}/${userId}/clear`;
const REASON = { reason: "The subscription ended, agreed in support" };
/** Valid, but names an invoice nobody has: for callers refused before it. */
const ANY_CLEAR = {
	...REASON,
	invoices: [
		{
			orderId: null,
			since: "2026-12-01T00:00:00.000Z",
			subscriptionId: "sub_1",
		},
	],
};
const CREATE = {
	acceptEula: true,
	gameId: "minecraft-java",
	location: "hel1",
	name: "Castle",
	planId: "ember",
} as const;

async function world() {
	const t = billedApp();
	const ops = await createUser("ops", { email: OPS_EMAIL });
	const owner = await createUser("owner");
	const fail = (reason = "past due", subscriptionId = "sub_1") =>
		mongoUnpaidInvoices.open({
			orderId: null,
			reason,
			subscriptionId,
			userId: owner.id,
		});
	await fail();
	/** The request of an operator who sees the open invoices as they are now. */
	const clearBody = async () => {
		const answer = await t.request(ops, "GET", LIST);
		const { accounts } = (await answer.json()) as UnpaidAccountsResponse;
		const invoices = accounts
			.filter((account) => account.userId === owner.id)
			.flatMap((account) => account.invoices)
			.map(({ orderId, since, subscriptionId }) => ({
				orderId,
				since,
				subscriptionId,
			}));
		return { ...REASON, invoices };
	};
	return { clearBody, fail, ops, owner, t };
}

const openCount = () => UnpaidInvoice.countDocuments({ paidAt: null });

describe("clearing an account's unpaid mark", () => {
	itMongo("an operator clears it and the owner can buy again", async () => {
		const { clearBody, ops, owner, t } = await world();
		// The subscription ended with an invoice Polar gave up on.
		polarState.subscriptionStatus = "canceled";
		polarState.orders = ["void", "paid"];
		const create = () => t.request(owner, "POST", "/api/servers", CREATE);
		expect((await create()).status).toBe(402);

		const listed = await t.request(ops, "GET", LIST);
		expect(listed.status).toBe(200);
		const { accounts } = (await listed.json()) as UnpaidAccountsResponse;
		expect(accounts).toMatchObject([
			{
				email: owner.email,
				invoices: [
					{ orderId: null, reason: "past due", subscriptionId: "sub_1" },
				],
				userId: owner.id,
			},
		]);

		const cleared = await t.request(
			ops,
			"POST",
			clearPath(owner.id),
			await clearBody()
		);
		expect(cleared.status).toBe(200);
		expect(await cleared.json()).toEqual({ cleared: 1, stillUnpaid: false });
		expect(await UnpaidInvoice.findOne({}).lean()).toMatchObject({
			clearedBy: ops.id,
			clearedReason: REASON.reason,
			paidAt: expect.any(Date),
		});
		expect(polarState.calls).toEqual([]);
		expect((await create()).status).toBe(201);
	});

	itMongo("writes who and why to the operator's audit log only", async () => {
		const { clearBody, ops, owner, t } = await world();
		await t.request(ops, "POST", clearPath(owner.id), await clearBody());
		const entries = await ActivityLog.find({
			type: "account.unpaid_cleared",
		}).lean();
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({
			metadata: {
				accountId: owner.id,
				cleared: 1,
				reason: REASON.reason,
				subscriptionIds: ["sub_1"],
			},
			userId: ops.id,
		});
		const audit = async (user: TestUser) =>
			await (await t.request(user, "GET", "/api/account/audit")).text();
		expect(await audit(ops)).toContain(REASON.reason);
		expect(await audit(owner)).not.toContain(REASON.reason);
	});

	itMongo("needs a reason and an open invoice", async () => {
		const { clearBody, ops, owner, t } = await world();
		const seen = await clearBody();
		for (const body of [
			{},
			REASON,
			{ ...seen, reason: "" },
			{ ...seen, reason: "   " },
			{ ...seen, invoices: [] },
		]) {
			const refused = await t.request(ops, "POST", clearPath(owner.id), body);
			expect(refused.status).toBe(400);
		}
		expect(await openCount()).toBe(1);
		// Somebody else's invoice is not cleared through another account.
		const none = await t.request(ops, "POST", clearPath(ops.id), seen);
		expect(none.status).toBe(404);
		expect(await openCount()).toBe(1);
		expect(await ActivityLog.countDocuments({})).toBe(0);
	});

	itMongo("a later failed payment marks the account again", async () => {
		const { clearBody, fail, ops, owner, t } = await world();
		// The failure the operator sees is from days before the next one.
		await UnpaidInvoice.updateOne(
			{},
			{ $set: { createdAt: new Date("2026-12-01T00:00:00.000Z") } }
		);
		const seen = await clearBody();
		const clear = () => t.request(ops, "POST", clearPath(owner.id), seen);
		expect((await clear()).status).toBe(200);
		await fail("past due again");
		expect(await openCount()).toBe(1);
		const row = await UnpaidInvoice.findOne({}).lean();
		expect(row?.clearedBy).toBeUndefined();
		expect(row?.clearedReason).toBeUndefined();
		// A second operator's page still shows the first failure.
		expect((await clear()).status).toBe(404);
		expect(await openCount()).toBe(1);
	});

	itMongo("an invoice that failed after the list was read stays", async () => {
		const { clearBody, fail, ops, owner, t } = await world();
		const seen = await clearBody();
		await fail("past due", "sub_2");
		const cleared = await t.request(ops, "POST", clearPath(owner.id), seen);
		expect(await cleared.json()).toEqual({ cleared: 1, stillUnpaid: true });
		const open = await UnpaidInvoice.find({ paidAt: null }).lean();
		expect(open.map((row) => row.subscriptionId)).toEqual(["sub_2"]);
	});

	itMongo("customers get 404, also for their own account", async () => {
		const { owner, t } = await world();
		expect((await t.request(owner, "GET", LIST)).status).toBe(404);
		const own = await t.request(owner, "POST", clearPath(owner.id), ANY_CLEAR);
		expect(own.status).toBe(404);
		expect(await openCount()).toBe(1);
	});

	itMongo("no API key of an operator reaches it", async () => {
		const { ops, owner, t } = await world();
		const scopes: ApiKeyScope[] = [
			{
				createServers: { max: 2 },
				ownerKey: true,
				permissions: ["power", "settings", "delete"],
				serverIds: "created",
			},
			{ ownerKey: true, permissions: [...PERMISSIONS], serverIds: "*" },
		];
		for (const scope of scopes) {
			const minted = await t.request(ops, "POST", "/api/account/api-keys", {
				name: "service",
				scope,
			});
			expect(minted.status).toBe(201);
			const { key } = (await minted.json()) as CreateApiKeyResponse;
			for (const [method, path] of [
				["GET", LIST],
				["POST", clearPath(owner.id)],
			] as const) {
				const answer = await t.app.request(path, {
					headers: {
						authorization: `Bearer ${key}`,
						"content-type": "application/json",
					},
					method,
					...(method === "POST" ? { body: JSON.stringify(ANY_CLEAR) } : {}),
				});
				expect(answer.status).toBe(403);
			}
		}
		expect(await openCount()).toBe(1);
	});

	itMongo("the platform token has no such route", async () => {
		const adminToken = "t".repeat(40);
		const t = createTestApp({ config: { adminToken } });
		const answer = await t.app.request("/internal/admin/v1/unpaid-accounts", {
			headers: { authorization: `Bearer ${adminToken}` },
		});
		expect(answer.status).toBe(404);
	});
});
