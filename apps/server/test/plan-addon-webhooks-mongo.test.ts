import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import {
	type PlanAddonsQuote,
	proratedCents,
} from "@alchemy/shared/plan-addons";

import { createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	addonsOf,
	calls,
	DAY,
	GB,
	json,
	paidServer,
	polarOrder,
	resetPolarCalls,
	SERVER_CENTS,
	subscriptionEvent,
	testApp,
} from "./helpers/plan-addon-polar-fakes";

/**
 * Plan add-ons end to end against MongoDB: the API opens the checkout or
 * moves the seats, and Polar's webhooks (through the same wrapper the app
 * mounts) apply, renew and end them. Covers a first purchase, a seat
 * change with its pro rata charge, a removal with its refund and replayed
 * webhooks (failed payments and capacity: plan-addon-lapse-mongo.test.ts).
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

beforeEach(resetPolarCalls);

describe("plan add-ons with Polar (MongoDB)", () => {
	itMongo(
		"create: a checkout, then the paid order applies it once",
		async () => {
			const { request, webhooks } = testApp();
			const owner = await createUser("owner");
			const server = await paidServer(owner);
			const id = server._id.toString();
			const quote = await json<PlanAddonsQuote>(
				await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
					extraMemoryGb: 0,
					extraServers: 1,
				}),
				200
			);
			expect(quote.lines[1]).toMatchObject({
				dueNowCents: SERVER_CENTS,
				kind: "checkout",
			});
			const applied = await json<{ checkoutUrl: string }>(
				await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
					acceptedDueNowCents: quote.dueNowCents,
					extraMemoryGb: 0,
					extraServers: 1,
				}),
				200
			);
			expect(applied.checkoutUrl).toBe("https://polar.test/chk");
			expect(calls).toEqual([
				{
					args: expect.objectContaining({
						externalCustomerId: owner.id,
						metadata: { planAddon: "extra-servers", serverId: id },
						products: ["prod_srv_spark"],
						seats: 1,
					}),
					method: "checkouts.create",
				},
			]);
			expect(await addonsOf(id)).toMatchObject({
				extraServers: 0,
				serversCheckoutId: "chk_addon",
				serversPendingCount: 1,
			});

			const periodEnd = new Date(Date.now() + 30 * DAY);
			const order = {
				data: {
					checkoutId: "chk_addon",
					customer: { externalId: owner.id },
					customerId: "cus_1",
					metadata: { planAddon: "extra-servers", serverId: id },
					productId: "prod_srv_spark",
					subscription: {
						currentPeriodEnd: periodEnd,
						metadata: { planAddon: "extra-servers", serverId: id },
					},
					subscriptionId: "sub_srv",
				},
			} as never;
			await webhooks.onOrderPaid?.(order);
			// Polar retries: the same order and the activation arrive again.
			await webhooks.onOrderPaid?.(order);
			await webhooks.onSubscriptionActive?.(
				subscriptionEvent("sub_srv", id, "extra-servers", {
					checkoutId: "chk_addon",
					currentPeriodEnd: periodEnd,
				})
			);
			expect(await addonsOf(id)).toMatchObject({
				extraServers: 1,
				serversCheckoutId: null,
				serversPendingCount: 0,
				serversPeriodEnd: periodEnd,
				serversSubscriptionId: "sub_srv",
			});
			const paidLogs = await ActivityLog.countDocuments({
				message: "Extra servers paid: 1",
				serverId: id,
			});
			expect(paidLogs).toBe(1);
			// The add-on never touched the plan's own payment.
			const after = await GameServer.findById(id).lean();
			expect(after?.billing).toMatchObject({
				checkoutId: "chk_plan",
				subscriptionId: "sub_plan",
			});
		}
	);

	itMongo(
		"change: more seats, charged pro rata on the next invoice",
		async () => {
			const { request, webhooks } = testApp();
			const owner = await createUser("owner");
			const periodEnd = new Date(Date.now() + 15 * DAY);
			const server = await paidServer(owner, {
				extraMemoryGb: 1,
				memoryPeriodEnd: periodEnd,
				memorySubscriptionId: "sub_mem",
			});
			const id = server._id.toString();
			const quote = await json<PlanAddonsQuote>(
				await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
					extraMemoryGb: 2,
					extraServers: 0,
				}),
				200
			);
			const expected = proratedCents({
				afterMonthlyCents: 2 * GB,
				beforeMonthlyCents: GB,
				now: new Date(),
				periodEnd,
			});
			expect(quote.lines[0]?.kind).toBe("next_invoice");
			expect(Math.abs(quote.dueNowCents - expected)).toBeLessThanOrEqual(1);
			expect(quote.dueNowCents).toBeLessThan(GB);
			expect(quote.dueNowCents).toBeGreaterThan(0);
			await json(
				await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
					acceptedDueNowCents: quote.dueNowCents,
					extraMemoryGb: 2,
					extraServers: 0,
				}),
				200
			);
			expect(calls).toEqual([
				{
					args: {
						id: "sub_mem",
						subscriptionUpdate: { prorationBehavior: "prorate", seats: 2 },
					},
					method: "subscriptions.update",
				},
			]);
			expect(await addonsOf(id)).toMatchObject({ extraMemoryGb: 2 });

			// The renewal moves the period; a replay changes nothing more.
			const renewed = new Date(periodEnd.getTime() + 30 * DAY);
			const update = subscriptionEvent("sub_mem", id, "extra-memory", {
				currentPeriodEnd: renewed,
			});
			await webhooks.onSubscriptionUpdated?.(update);
			await webhooks.onSubscriptionUpdated?.(update);
			expect(await addonsOf(id)).toMatchObject({
				extraMemoryGb: 2,
				memoryPeriodEnd: renewed,
				memorySubscriptionId: "sub_mem",
			});
		}
	);

	itMongo("a stale amount is refused and nothing is charged", async () => {
		const { request } = testApp();
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraMemoryGb: 1,
			memoryPeriodEnd: new Date(Date.now() + 15 * DAY),
			memorySubscriptionId: "sub_mem",
		});
		const response = await request(
			owner,
			"PUT",
			`/api/servers/${server._id}/plan-addons`,
			{ acceptedDueNowCents: GB, extraMemoryGb: 2, extraServers: 0 }
		);
		expect(response.status).toBe(409);
		expect(((await response.json()) as { code: string }).code).toBe(
			"quote_changed"
		);
		expect(calls).toEqual([]);
	});

	itMongo(
		"cancel: the last unit refunds the unused days and ends it",
		async () => {
			const { request, webhooks } = testApp();
			const owner = await createUser("owner");
			const server = await paidServer(owner, {
				extraMemoryGb: 1,
				memoryPeriodEnd: new Date(Date.now() + 10 * DAY),
				memorySubscriptionId: "sub_mem",
			});
			const id = server._id.toString();
			const quote = await json<PlanAddonsQuote>(
				await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
					extraMemoryGb: 0,
					extraServers: 0,
				}),
				200
			);
			expect(quote.lines[0]?.kind).toBe("refund");
			expect(quote.dueNowCents).toBeLessThan(0);
			await json(
				await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
					acceptedDueNowCents: quote.dueNowCents,
					extraMemoryGb: 0,
					extraServers: 0,
				}),
				200
			);
			expect(calls.map((call) => call.method)).toEqual([
				"orders.list",
				"refunds.create",
				"subscriptions.revoke",
			]);
			expect(calls[1]?.args).toMatchObject({
				amount: -quote.dueNowCents,
				orderId: "ord_last",
			});
			expect(await addonsOf(id)).toMatchObject({
				extraMemoryGb: 0,
				memorySubscriptionId: null,
			});
			// Polar then reports the revoke: already ended, nothing changes.
			await webhooks.onSubscriptionRevoked?.(
				subscriptionEvent("sub_mem", id, "extra-memory", { status: "canceled" })
			);
			expect(await addonsOf(id)).toMatchObject({ extraMemoryGb: 0 });
		}
	);

	itMongo("a refund is never more than the last payment", async () => {
		polarOrder.netAmount = 100;
		const { request } = testApp();
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraServers: 1,
			serversPeriodEnd: new Date(Date.now() + 25 * DAY),
			serversSubscriptionId: "sub_srv",
		});
		const id = server._id.toString();
		const quote = await json<PlanAddonsQuote>(
			await request(owner, "POST", `/api/servers/${id}/plan-addons/quote`, {
				extraMemoryGb: 0,
				extraServers: 0,
			}),
			200
		);
		await json(
			await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
				acceptedDueNowCents: quote.dueNowCents,
				extraMemoryGb: 0,
				extraServers: 0,
			}),
			200
		);
		expect(calls[1]).toMatchObject({
			args: { amount: 100 },
			method: "refunds.create",
		});
	});
});
