import { describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { ActivityEntryDto } from "@alchemy/shared/api";

import { transferRefundCents } from "../src/billing/transfer-settlement";
import { requestServerDeletion } from "../src/services/server-delete";
import type { TestUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	methods,
	PRODUCTS,
	payCheckout,
	SPARK_CENTS,
	TRANSFER_MODELS,
	world,
} from "./helpers/transfer-polar-fakes";

/**
 * Security review LOW findings of paid ownership transfers, against
 * MongoDB: a new offer never replaces one waiting for its payment (LOW 1),
 * a delete loaded before the paid switch never deletes the new owner's
 * server (LOW 2), the old period's refund follows what was paid, not the
 * list price (LOW 4), and members other than the owner read no Polar ids,
 * refunds or the target's address in the activity feed (LOW 5). LOW 3 is
 * in usage-account-mongo.test.ts.
 */
const itMongo = registerMongoSuite({
	collections: ["user"],
	models: TRANSFER_MODELS,
});

type World = Awaited<ReturnType<typeof world>>;

const payTarget = (w: World) =>
	payCheckout(w.fake, {
		checkoutId: "chk_t1",
		customer: w.target,
		productId: PRODUCTS.spark,
		serverId: w.id,
		subscriptionId: "sub_new",
	});

async function activityOf(w: World, user: TestUser) {
	const res = await w.t.request(user, "GET", `/api/servers/${w.id}/activity`);
	expect(res.status).toBe(200);
	return ((await res.json()) as { activity: ActivityEntryDto[] }).activity;
}

describe("paid ownership transfer hardening (MongoDB)", () => {
	itMongo(
		"LOW 1: no new offer while one waits for its payment; the owner cancels first",
		async () => {
			const w = await world("subscription");
			await w.offer();
			await w.accept();
			for (const to of [w.target, w.stranger]) {
				const again = await w.offerTo(w.owner, to);
				expect(again.status).toBe(409);
				expect(again.body.error?.code).toBe("transfer_unavailable");
			}
			const waiting = (await w.doc())?.ownershipTransfer;
			expect(waiting).toMatchObject({
				checkoutId: "chk_t1",
				status: "awaiting_payment",
				toUserId: w.target.id,
			});
			// The target's checkout still moves the server; nothing is refunded
			// of their payment.
			const paid = await payTarget(w);
			await w.webhooks.onOrderPaid?.(paid.order);
			expect((await w.doc())?.userId).toBe(w.target.id);
			expect(w.fake.state.orders.get("ord_sub_new")?.refundedAmount).toBe(0);
		}
	);

	itMongo("LOW 1: after a cancel the server can be offered again", async () => {
		const w = await world("subscription");
		await w.offer();
		await w.accept();
		expect((await w.t.request(w.owner, "DELETE", w.path)).status).toBe(200);
		const again = await w.offerTo(w.owner, w.stranger);
		expect(again.status).toBe(201);
		expect((await w.doc())?.ownershipTransfer?.toUserId).toBe(w.stranger.id);
	});

	itMongo(
		"LOW 2: a delete loaded before the paid switch stops and cancels nothing",
		async () => {
			const w = await world("subscription");
			await w.offer();
			await w.accept();
			const stale = await GameServer.findById(w.id).exec();
			if (!stale) {
				throw new Error("no server");
			}
			const paid = await payTarget(w);
			await w.webhooks.onOrderPaid?.(paid.order);
			const revokesAfterSwitch = methods(w.fake, "subscriptions.revoke");
			expect(revokesAfterSwitch).toHaveLength(1);

			await expect(
				requestServerDeletion(w.t.deps, stale, w.owner.id)
			).rejects.toMatchObject({ code: "invalid_state", status: 409 });
			const after = await w.doc();
			expect(after?.userId).toBe(w.target.id);
			expect(after?.status).toBe("hibernated");
			expect(after?.billing?.subscriptionId).toBe("sub_new");
			// Nothing more was revoked or ended; no destroy was queued.
			expect(methods(w.fake, "subscriptions.revoke")).toEqual(
				revokesAfterSwitch
			);
			expect(methods(w.fake, "subscriptions.update")).toHaveLength(0);
			expect(w.fake.state.subscriptions.get("sub_new")?.status).toBe("active");
			expect(
				await ProvisionJob.countDocuments({ action: "destroy", serverId: w.id })
			).toBe(0);

			// The new owner's own delete still works.
			const fresh = await GameServer.findById(w.id).exec();
			if (!fresh) {
				throw new Error("no server");
			}
			const deleted = await requestServerDeletion(
				w.t.deps,
				fresh,
				w.target.id
			);
			expect(deleted.status).toBe("deleting");
			expect(w.fake.state.subscriptions.get("sub_new")?.status).toBe(
				"canceled"
			);
			// A second delete of the same load is a no-op.
			const repeat = await requestServerDeletion(w.t.deps, fresh, w.target.id);
			expect(repeat.status).toBe("deleting");
			expect(
				await ProvisionJob.countDocuments({ action: "destroy", serverId: w.id })
			).toBe(1);
		}
	);

	itMongo(
		"LOW 2: a delete that came first wins; the late payment is refunded",
		async () => {
			const w = await world("subscription");
			await w.offer();
			await w.accept();
			const loaded = await GameServer.findById(w.id).exec();
			if (!loaded) {
				throw new Error("no server");
			}
			await requestServerDeletion(w.t.deps, loaded, w.owner.id);
			const paid = await payTarget(w);
			await w.webhooks.onOrderPaid?.(paid.order);
			const after = await w.doc();
			expect(after?.userId).toBe(w.owner.id);
			expect(after?.status).toBe("deleting");
			expect(w.fake.state.orders.get("ord_sub_new")?.refundedAmount).toBe(
				SPARK_CENTS
			);
			expect(w.fake.state.subscriptions.get("sub_new")?.status).toBe(
				"canceled"
			);
		}
	);

	itMongo(
		"LOW 4: a discounted last payment is refunded its unused share, not the list price's",
		async () => {
			const w = await world("subscription");
			const paidCents = Math.round(SPARK_CENTS * 0.4);
			const old = w.fake.state.orders.get("ord_old");
			if (!old) {
				throw new Error("no order");
			}
			old.netAmount = paidCents;
			await w.offer();
			await w.accept();
			const switchedAt = new Date();
			const paid = await payTarget(w);
			await w.webhooks.onOrderPaid?.(paid.order);
			const refunds = methods(w.fake, "refunds.create");
			expect(refunds).toHaveLength(1);
			const refunded = refunds[0]?.args.amount as number;
			const expected = transferRefundCents({
				at: switchedAt,
				paidCents,
				periodEnd: w.periodEnd,
				refundableCents: paidCents,
			});
			expect(refunded).toBeGreaterThan(0);
			expect(Math.abs(refunded - expected)).toBeLessThanOrEqual(1);
			// About half the period was left: about half of what was paid,
			// where the list price would have refunded all of it.
			expect(refunded).toBeLessThan(paidCents * 0.6);
		}
	);

	itMongo(
		"LOW 5: only the owner reads Polar ids and refunds; nobody reads the target's address",
		async () => {
			const w = await world("subscription");
			await w.offer();
			await w.accept();
			const paid = await payTarget(w);
			await w.webhooks.onOrderPaid?.(paid.order);

			const hidden = ["checkoutId", "refundedCents", "subscriptionId"];
			// The former owner and another member are members now.
			for (const member of [w.owner, w.stranger]) {
				const feed = await activityOf(w, member);
				const types = feed.map((entry) => entry.type);
				expect(types).toContain("ownership.transferred");
				expect(types).toContain("billing.transfer_settled");
				for (const entry of feed) {
					for (const key of hidden) {
						expect(entry.metadata).not.toHaveProperty(key);
					}
					expect(entry.message).not.toContain(w.target.email);
				}
			}
			// The new owner keeps them.
			const own = await activityOf(w, w.target);
			const moved = own.find((entry) => entry.type === "ownership.transferred");
			expect(moved?.metadata).toMatchObject({
				checkoutId: "chk_t1",
				subscriptionId: "sub_new",
			});
			const settled = own.find(
				(entry) => entry.type === "billing.transfer_settled"
			);
			expect(settled?.metadata).toHaveProperty("refundedCents");
			expect(settled?.metadata).toHaveProperty("subscriptionId", "sub_old");
			for (const entry of own) {
				expect(entry.message).not.toContain(w.target.email);
			}
		}
	);
});
