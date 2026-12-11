import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";

import {
	settleOwnershipTransfers,
	transferRefundCents,
} from "../src/billing/transfer-settlement";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	DAY,
	methods,
	PRODUCTS,
	payCheckout,
	SPARK_CENTS,
	TRANSFER_MODELS,
	world,
} from "./helpers/transfer-polar-fakes";

/**
 * Security HIGH, against MongoDB: a server handed on again (A to B, then B
 * to C). B paid for it with a transfer subscription, whose later payment
 * events (its end at the period end, a renewal, its last usage invoice)
 * still carry `metadata.kind = "transfer"` once the server is C's. They
 * must never be taken for an orphaned handover payment: nothing of B's is
 * refunded in full or revoked by them, and the server stays bound to C.
 */
const itMongo = registerMongoSuite({
	collections: ["user"],
	models: TRANSFER_MODELS,
});

type World = Awaited<ReturnType<typeof world>>;

/** A hands the server to B, who pays with `sub_b` (checkout `chk_t1`). */
async function handToB(w: World, productId: string) {
	await w.offer();
	expect((await w.accept()).body.status).toBe("awaiting_payment");
	const paid = await payCheckout(w.fake, {
		checkoutId: "chk_t1",
		customer: w.target,
		productId,
		serverId: w.id,
		subscriptionId: "sub_b",
	});
	await w.webhooks.onOrderPaid?.(paid.order);
	await w.webhooks.onSubscriptionActive?.(paid.active);
	const doc = await w.doc();
	expect(doc?.userId).toBe(w.target.id);
	expect(doc?.billing?.subscriptionId).toBe("sub_b");
	expect(doc?.ownershipTransferSettlement ?? null).toBeNull();
	return paid;
}

/** B offers the server on to C (the stranger), who opens checkout `chk_t2`. */
async function offerToC(w: World) {
	const offered = await w.offerTo(w.target, w.stranger);
	expect(offered.status).toBe(201);
	const accepted = await w.accept(w.stranger);
	expect(accepted.body).toMatchObject({
		checkoutUrl: "https://polar.test/chk_t2",
		status: "awaiting_payment",
	});
	return await payCheckout(w.fake, {
		checkoutId: "chk_t2",
		customer: w.stranger,
		productId:
			(await w.doc())?.billing?.mode === "usage"
				? PRODUCTS.usage
				: PRODUCTS.spark,
		serverId: w.id,
		subscriptionId: "sub_c",
	});
}

/** The server ended up C's, paid by C's subscription. */
async function expectBoundToC(w: World) {
	const doc = await w.doc();
	expect(doc?.userId).toBe(w.stranger.id);
	expect(doc?.billing).toMatchObject({
		checkoutId: "chk_t2",
		subscriptionId: "sub_c",
	});
	expect(doc?.ownershipTransfer ?? null).toBeNull();
	expect(doc?.ownershipTransferSettlement ?? null).toBeNull();
	expect(doc?.transferSubscriptionIds).toEqual(["sub_b", "sub_c"]);
	expect(
		await ActivityLog.countDocuments({ type: "billing.transfer_refunded" })
	).toBe(0);
}

describe("a server handed on again (Security HIGH, MongoDB)", () => {
	itMongo(
		"usage: B's subscription ends at its period end; its later events refund and revoke nothing",
		async () => {
			const w = await world("usage");
			const paidB = await handToB(w, PRODUCTS.usage);
			const paidC = await offerToC(w);
			await w.webhooks.onSubscriptionActive?.(paidC.active);
			await w.webhooks.onOrderPaid?.(paidC.order);

			// No other server uses B's subscription: it ends at its period end,
			// so B's last usage is still invoiced.
			const subB = w.fake.state.subscriptions.get("sub_b");
			expect(subB?.cancelAtPeriodEnd).toBe(true);
			// Polar announces that at once, the subscription still active...
			await w.webhooks.onSubscriptionUpdated?.({
				data: {
					...(paidB.active as { data: Record<string, unknown> }).data,
					cancelAtPeriodEnd: true,
				},
			} as never);
			// ...replays B's first payment, then B pays the last usage invoice.
			await w.webhooks.onOrderPaid?.(paidB.order);
			await w.webhooks.onSubscriptionActive?.(paidB.active);
			await w.webhooks.onOrderPaid?.(paidB.renew(1));

			await expectBoundToC(w);
			// Usage billing refunds nothing; B's subscription is never revoked.
			expect(methods(w.fake, "refunds.create")).toHaveLength(0);
			expect(methods(w.fake, "subscriptions.revoke")).toHaveLength(0);
			expect(subB?.status).toBe("active");
			expect(w.fake.state.orders.get("ord_sub_b")?.refundedAmount).toBe(0);
			expect(w.fake.state.orders.get("ord_sub_b_r1")?.refundedAmount).toBe(0);
			// A's subscription ended at its period end with the first handover.
			expect(w.fake.state.subscriptions.get("sub_old")?.cancelAtPeriodEnd).toBe(
				true
			);
		}
	);

	itMongo(
		"subscription: B gets the unused part back once; a renewal while the revoke fails is not refunded as an orphan",
		async () => {
			const w = await world("subscription");
			const paidB = await handToB(w, PRODUCTS.spark);
			// Twenty days of B's period are used when B hands the server on.
			const periodEnd = new Date(Date.now() + 10 * DAY);
			await GameServer.updateOne(
				{ _id: w.id },
				{ $set: { "billing.currentPeriodEnd": periodEnd } }
			).exec();
			const paidC = await offerToC(w);
			// Polar keeps refusing to revoke B's subscription.
			w.fake.state.failRevokes = true;
			const switchedAt = new Date();
			await expect(
				w.webhooks.onOrderPaid?.(paidC.order) as Promise<unknown>
			).rejects.toThrow("Polar refused the revoke");
			expect((await w.doc())?.ownershipTransferSettlement).toMatchObject({
				lastError: "Polar refused the revoke",
				oldSubscriptionId: "sub_b",
			});
			const refundsAtSwitch = methods(w.fake, "refunds.create").length;

			// B's subscription renews meanwhile; Polar replays its events.
			await w.webhooks.onOrderPaid?.(paidB.renew(1));
			await w.webhooks.onSubscriptionUpdated?.(paidB.active);
			await w.webhooks.onOrderPaid?.(paidB.order);
			expect(methods(w.fake, "refunds.create")).toHaveLength(refundsAtSwitch);
			expect(w.fake.state.orders.get("ord_sub_b_r1")?.refundedAmount).toBe(0);

			// The settlement is retried once Polar works again.
			w.fake.state.failRevokes = false;
			expect(await settleOwnershipTransfers(w.fake.polar)).toBe(1);
			await w.webhooks.onSubscriptionActive?.(paidC.active);
			await w.webhooks.onOrderPaid?.(paidB.renew(2));

			await expectBoundToC(w);
			// B got the unused part of what B paid back, once, never in full.
			const refundedB =
				w.fake.state.orders.get("ord_sub_b")?.refundedAmount ?? 0;
			const unused = transferRefundCents({
				at: switchedAt,
				paidCents: SPARK_CENTS,
				periodEnd,
				refundableCents: SPARK_CENTS,
			});
			expect(refundedB).toBeGreaterThan(0);
			expect(refundedB).toBeLessThan(SPARK_CENTS / 2);
			expect(Math.abs(refundedB - unused)).toBeLessThanOrEqual(1);
			const toB = methods(w.fake, "refunds.create").filter((call) =>
				String(call.args.orderId).startsWith("ord_sub_b")
			);
			expect(toB).toHaveLength(1);
			// B's subscription was ended by the settlement, C's is untouched.
			expect(w.fake.state.subscriptions.get("sub_b")?.status).toBe("canceled");
			expect(w.fake.state.subscriptions.get("sub_c")?.status).toBe("active");
			expect(w.fake.state.orders.get("ord_sub_c")?.refundedAmount).toBe(0);
			expect(
				await ActivityLog.countDocuments({ type: "billing.transfer_settled" })
			).toBe(2);
		}
	);
});
