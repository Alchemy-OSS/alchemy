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
	json,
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
				serversSubscriptionId: null,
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
			await webhooks.onOrderPaid?.({
				data: {
					checkoutId: "chk_addon",
					customer: { externalId: owner.id },
					customerId: "cus_1",
					metadata: { planAddon: "extra-servers", serverId: id },
					productId: "prod_srv_spark",
					subscription: {
						currentPeriodEnd: new Date(Date.now() + 30 * DAY),
						metadata: { planAddon: "extra-servers", serverId: id },
					},
					subscriptionId: "sub_srv_2",
				},
			} as never);
			expect(await addonsOf(id)).toMatchObject({
				extraServers: 1,
				serversSubscriptionId: "sub_srv_2",
			});
			const lifted = await GameServer.findById(extra._id).lean();
			expect(lifted?.suspendedAt ?? null).toBeNull();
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
				code: ((await response.json()) as { code: string }).code,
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
			expect(((await response.json()) as { code: string }).code).toBe(
				"plan_addon_not_offered"
			);
			expect(calls).toEqual([]);
		}
	);
});
