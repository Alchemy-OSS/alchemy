import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type {
	PlanAddonsDto,
	PlanAddonsQuote,
} from "@alchemy/shared/plan-addons";

import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	addonsOf,
	calls,
	DAY,
	errorCode,
	json,
	paidOrder,
	paidServer,
	resetPolarCalls,
	SERVER_CENTS,
	SPARK_GAME,
	subscriptionEvent,
	testApp,
} from "./helpers/plan-addon-polar-fakes";

/**
 * Plan add-ons against MongoDB when things go wrong: a failed payment
 * (and paying again), a region without room, and billing switched off.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

beforeEach(resetPolarCalls);

describe("plan add-ons with Polar: failures (MongoDB)", () => {
	itMongo(
		"failed payment: extra servers are suspended, payment lifts them",
		async () => {
			const { deps, request, webhooks } = testApp();
			const owner = await createUser("owner");
			const server = await paidServer(owner, {
				extraServers: 1,
				serversPeriodEnd: new Date(Date.now() + 5 * DAY),
				serversSubscriptionId: "sub_srv",
			});
			const id = server._id.toString();
			const extra = await createGameServer(owner.id, {
				extraServerOf: id,
				planId: "spark",
				status: "active",
			});
			await webhooks.onSubscriptionUpdated?.(
				subscriptionEvent("sub_srv", id, "extra-servers", {
					status: "past_due",
				})
			);
			expect(await addonsOf(id)).toMatchObject({
				extraServers: 0,
				// Kept: the units come back when this subscription is paid.
				serversSubscriptionId: "sub_srv",
			});
			const suspended = await GameServer.findById(extra._id).lean();
			expect(suspended?.suspendedAt).toBeInstanceOf(Date);
			expect(
				await deps.queue.hasPendingJob(extra._id.toString(), ["hibernate"])
			).toBe(true);
			// The main server's own plan is untouched.
			const main = await GameServer.findById(id).lean();
			expect(main?.suspendedAt ?? null).toBeNull();
			// A replay of the failure changes nothing more.
			await webhooks.onSubscriptionUpdated?.(
				subscriptionEvent("sub_srv", id, "extra-servers", {
					status: "past_due",
				})
			);
			expect(await addonsOf(id)).toMatchObject({ extraServers: 0 });

			// Buying it again: a new checkout, and its payment lifts the suspension.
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
			await json(
				await request(owner, "PUT", `/api/servers/${id}/plan-addons`, {
					acceptedDueNowCents: quote.dueNowCents,
					extraMemoryGb: 0,
					extraServers: 1,
				}),
				200
			);
			await webhooks.onOrderPaid?.(
				paidOrder("sub_srv_2", id, "extra-servers")
			);
			expect(await addonsOf(id)).toMatchObject({
				extraServers: 1,
				serversSubscriptionId: "sub_srv_2",
			});
			const lifted = await GameServer.findById(extra._id).lean();
			expect(lifted?.suspendedAt ?? null).toBeNull();
			// The unpaid subscription is ended: it never charges next to the new.
			expect(calls.at(-1)).toEqual({
				args: { id: "sub_srv" },
				method: "subscriptions.revoke",
			});
			await webhooks.onSubscriptionRevoked?.(
				subscriptionEvent("sub_srv", id, "extra-servers", {
					status: "canceled",
				})
			);
			expect(await addonsOf(id)).toMatchObject({
				extraServers: 1,
				serversSubscriptionId: "sub_srv_2",
			});
		}
	);

	itMongo(
		"a late renewal lifts as many extra servers as it pays for",
		async () => {
			const { webhooks } = testApp();
			const owner = await createUser("owner");
			const server = await paidServer(owner, {
				extraServers: 2,
				serversPeriodEnd: new Date(Date.now() + 5 * DAY),
				serversSubscriptionId: "sub_srv",
			});
			const id = server._id.toString();
			const extras: string[] = [];
			for (const name of ["First", "Second"]) {
				const extra = await createGameServer(owner.id, {
					extraServerOf: id,
					name,
					planId: "spark",
					status: "active",
				});
				extras.push(extra._id.toString());
			}
			const suspendedNames = async () => {
				const docs = await GameServer.find({
					_id: { $in: extras },
					suspendedAt: { $ne: null },
				})
					.sort({ createdAt: 1 })
					.lean();
				return docs.map((doc) => doc.name);
			};
			await webhooks.onSubscriptionUpdated?.(
				subscriptionEvent("sub_srv", id, "extra-servers", {
					seats: 2,
					status: "past_due",
				})
			);
			expect(await suspendedNames()).toEqual(["First", "Second"]);

			// Paid at last, for one of the two: the older one runs again.
			await webhooks.onOrderPaid?.(
				paidOrder("sub_srv", id, "extra-servers", { seats: 1 })
			);
			expect(await addonsOf(id)).toMatchObject({
				extraServers: 1,
				serversSubscriptionId: "sub_srv",
			});
			expect(await suspendedNames()).toEqual(["Second"]);

			// A second seat brings the other one back.
			await webhooks.onSubscriptionUpdated?.(
				subscriptionEvent("sub_srv", id, "extra-servers", { seats: 2 })
			);
			expect(await suspendedNames()).toEqual([]);
			expect(calls).toEqual([]);
		}
	);

	itMongo(
		"a payment for a deleted server or another plan is given back",
		async () => {
			const { webhooks } = testApp();
			const owner = await createUser("owner");
			const server = await paidServer(owner);
			const id = server._id.toString();
			await webhooks.onOrderPaid?.(
				paidOrder("sub_other", id, "extra-servers", {
					productId: "prod_srv_ember",
				})
			);
			await GameServer.updateOne(
				{ _id: server._id },
				{ desiredState: "deleted" }
			);
			await webhooks.onOrderPaid?.(paidOrder("sub_late", id, "extra-memory"));
			expect(calls.map(({ args, method }) => [method, args])).toEqual([
				[
					"refunds.create",
					expect.objectContaining({ amount: 10_000, orderId: "ord_sub_other" }),
				],
				["subscriptions.revoke", { id: "sub_other" }],
				[
					"refunds.create",
					expect.objectContaining({ amount: 10_000, orderId: "ord_sub_late" }),
				],
				["subscriptions.revoke", { id: "sub_late" }],
			]);
			expect(await addonsOf(id)).toMatchObject({
				extraMemoryGb: 0,
				extraServers: 0,
			});
		}
	);

	itMongo("no room in the region: refused before any checkout", async () => {
		const { deps, request } = testApp();
		(
			deps.capacity as unknown as {
				blockingResource: () => Promise<string | null>;
			}
		).blockingResource = () => Promise.resolve("servers");
		const owner = await createUser("owner");
		const server = await paidServer(owner, {
			extraServers: 1,
			serversPeriodEnd: new Date(Date.now() + 5 * DAY),
			serversSubscriptionId: "sub_srv",
		});
		const id = server._id.toString();
		for (const [method, path, body] of [
			[
				"POST",
				`/api/servers/${id}/plan-addons/quote`,
				{ extraMemoryGb: 0, extraServers: 2 },
			],
			[
				"PUT",
				`/api/servers/${id}/plan-addons`,
				{ acceptedDueNowCents: 0, extraMemoryGb: 0, extraServers: 2 },
			],
			[
				"POST",
				`/api/servers/${id}/plan-addons/servers`,
				{ gameId: SPARK_GAME?.id, name: "Copy" },
			],
		] as const) {
			const response = await request(owner, method, path, body);
			expect({
				code: await errorCode(response),
				path,
			}).toEqual({
				code: "capacity_unavailable",
				path,
			});
		}
		expect(calls).toEqual([]);
		expect(await GameServer.countDocuments({ extraServerOf: id })).toBe(0);
	});

	itMongo(
		"billing off: nothing is offered and nothing can be added",
		async () => {
			const { request } = testApp("disabled");
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id, { planId: "spark" });
			const id = server._id.toString();
			const state = await json<PlanAddonsDto>(
				await request(owner, "GET", `/api/servers/${id}/plan-addons`),
				200
			);
			expect(state.extraMemory.offered).toBe(false);
			expect(state.extraServers.offered).toBe(false);
			const catalog = await json<{ features: { planAddons?: boolean } }>(
				await request(null, "GET", "/api/catalog"),
				200
			);
			expect(catalog.features.planAddons).toBeUndefined();
			const response = await request(
				owner,
				"PUT",
				`/api/servers/${id}/plan-addons`,
				{
					acceptedDueNowCents: 0,
					extraMemoryGb: 1,
					extraServers: 0,
				}
			);
			expect(response.status).toBe(409);
			expect(await errorCode(response)).toBe("plan_addon_not_offered");
			expect(calls).toEqual([]);
		}
	);
});
