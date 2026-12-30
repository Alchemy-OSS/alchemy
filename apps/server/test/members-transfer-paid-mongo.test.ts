import { describe, expect, spyOn } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";

import { BillingService } from "../src/billing/service";
import { transferRefundCents } from "../src/billing/transfer-settlement";
import { createGameServer } from "./helpers/app";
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
 * Paid ownership transfers against MongoDB, through the routes and the
 * webhook wrappers the app mounts: the target pays with their own Polar
 * checkout (or joins their usage subscription), the payment moves the
 * server and its payer binding in one update, and the old owner's billing
 * ends after it (refund and revoke, or the usage subscription's end).
 * Late, foreign and failing payments: members-transfer-paid-failures-mongo.
 */
const itMongo = registerMongoSuite({
	collections: ["user"],
	models: TRANSFER_MODELS,
});

describe("paid ownership transfer (MongoDB)", () => {
	itMongo(
		"subscription: the target pays, the server and its billing move, the old period is refunded",
		async () => {
			const w = await world("subscription");
			const offered = await w.offer();
			expect(offered.transfer?.payment).toEqual({
				amountCents: SPARK_CENTS,
				interval: "month",
				kind: "subscription",
				status: "offered",
			});
			const accepted = await w.accept();
			expect(accepted.status).toBe(200);
			expect(accepted.body).toEqual({
				checkoutUrl: "https://polar.test/chk_t1",
				serverId: w.id,
				status: "awaiting_payment",
			});
			const [checkout] = methods(w.fake, "checkouts.create");
			expect(checkout?.args).toMatchObject({
				externalCustomerId: w.target.id,
				metadata: { kind: "transfer", serverId: w.id },
				products: [PRODUCTS.spark],
			});
			// Nothing moved yet; both sides see the payment is awaited.
			expect((await w.doc())?.userId).toBe(w.owner.id);
			expect((await w.read(w.owner)).transfer?.payment?.status).toBe(
				"awaiting_payment"
			);
			// Accepting again reuses the open checkout.
			expect((await w.accept()).body.checkoutUrl).toBe(
				"https://polar.test/chk_t1"
			);
			expect(methods(w.fake, "checkouts.create")).toHaveLength(1);

			const switchedAt = Date.now();
			const paid = await payCheckout(w.fake, {
				checkoutId: "chk_t1",
				customer: w.target,
				productId: PRODUCTS.spark,
				serverId: w.id,
				subscriptionId: "sub_new",
			});
			await w.webhooks.onOrderPaid?.(paid.order);

			const after = await w.doc();
			expect(after?.userId).toBe(w.target.id);
			expect(after?.billing).toMatchObject({
				checkoutId: "chk_t1",
				polarCustomerId: "cus_target",
				subscriptionId: "sub_new",
			});
			expect(after?.ownershipTransfer ?? null).toBeNull();
			expect(after?.ownershipTransferSettlement ?? null).toBeNull();
			// The old owner stays on as a member; the new owner has no row.
			expect(
				await ServerMember.exists({ serverId: after?._id, userId: w.owner.id })
			).not.toBeNull();
			expect(
				await ServerMember.exists({ serverId: after?._id, userId: w.target.id })
			).toBeNull();
			// The unused part of the old period came back, then it was revoked.
			const refunds = methods(w.fake, "refunds.create");
			expect(refunds).toHaveLength(1);
			const expected = transferRefundCents({
				at: new Date(switchedAt),
				paidCents: SPARK_CENTS,
				periodEnd: w.periodEnd,
				refundableCents: SPARK_CENTS,
			});
			const refunded = refunds[0]?.args.amount as number;
			expect(refunded).toBeGreaterThan(0);
			expect(Math.abs(refunded - expected)).toBeLessThanOrEqual(1);
			expect(refunds[0]?.args.orderId).toBe("ord_old");
			expect(methods(w.fake, "subscriptions.revoke")).toEqual([
				{ args: { id: "sub_old" }, method: "subscriptions.revoke" },
			]);
			expect(
				await ActivityLog.countDocuments({ type: "ownership.transferred" })
			).toBe(1);
			const outcome = await w.read(w.owner);
			expect(outcome.outcome?.status).toBe("completed");
			expect(outcome.outcome?.toUserId).toBe(w.target.id);
		}
	);

	itMongo(
		"a monthly host set to end renews again once the new owner paid (#228)",
		async () => {
			const renewHost = spyOn(BillingService.prototype, "renewHost");
			try {
				const w = await world("subscription");
				await w.offer();
				await w.accept();
				const paid = await payCheckout(w.fake, {
					checkoutId: "chk_t1",
					customer: w.target,
					productId: PRODUCTS.spark,
					serverId: w.id,
					subscriptionId: "sub_new",
				});
				// Not before the payment: the old owner may have canceled.
				expect(renewHost).not.toHaveBeenCalled();
				await w.webhooks.onOrderPaid?.(paid.order);
				expect(
					renewHost.mock.calls.map(([server]) => [
						server._id.toString(),
						server.userId.toString(),
					])
				).toEqual([[w.id, w.target.id]]);
			} finally {
				renewHost.mockRestore();
			}
		}
	);

	itMongo(
		"webhook replay and events out of order change nothing twice",
		async () => {
			const w = await world("subscription");
			await w.offer();
			await w.accept();
			const paid = await payCheckout(w.fake, {
				checkoutId: "chk_t1",
				customer: w.target,
				productId: PRODUCTS.spark,
				serverId: w.id,
				subscriptionId: "sub_new",
			});
			// The activation first, then the order, then both again.
			await w.webhooks.onSubscriptionActive?.(paid.active);
			await w.webhooks.onOrderPaid?.(paid.order);
			await w.webhooks.onSubscriptionActive?.(paid.active);
			await w.webhooks.onOrderPaid?.(paid.order);
			await w.webhooks.onSubscriptionUpdated?.(paid.active);

			const after = await w.doc();
			expect(after?.userId).toBe(w.target.id);
			expect(after?.billing?.subscriptionId).toBe("sub_new");
			expect(methods(w.fake, "refunds.create")).toHaveLength(1);
			expect(methods(w.fake, "subscriptions.revoke")).toHaveLength(1);
			// The new owner's own payment is never refunded.
			expect(w.fake.state.orders.get("ord_sub_new")?.refundedAmount).toBe(0);
			expect(
				await ActivityLog.countDocuments({ type: "ownership.transferred" })
			).toBe(1);
			expect(
				await ActivityLog.countDocuments({ type: "billing.transfer_settled" })
			).toBe(1);
		}
	);

	itMongo("two accepts at the same time share one checkout", async () => {
		const w = await world("subscription");
		await w.offer();
		const [first, second] = await Promise.all([w.accept(), w.accept()]);
		expect(first.status).toBe(200);
		expect(second.status).toBe(200);
		expect(first.body.checkoutUrl).toBe(second.body.checkoutUrl ?? "");
		const stored = (await w.doc())?.ownershipTransfer;
		expect(stored?.checkoutUrl).toBe(first.body.checkoutUrl ?? "");
		// A checkout that lost the race (if one was opened) is an orphan:
		// paying it refunds it and moves nothing.
		const created = methods(w.fake, "checkouts.create").length;
		if (created > 1) {
			const loser = stored?.checkoutId === "chk_t1" ? "chk_t2" : "chk_t1";
			const paid = await payCheckout(w.fake, {
				checkoutId: loser,
				customer: w.target,
				productId: PRODUCTS.spark,
				serverId: w.id,
				subscriptionId: "sub_loser",
			});
			await w.webhooks.onOrderPaid?.(paid.order);
			expect((await w.doc())?.userId).toBe(w.owner.id);
			expect(w.fake.state.orders.get("ord_sub_loser")?.refundedAmount).toBe(
				SPARK_CENTS
			);
		}
	});

	itMongo(
		"usage: a target without a usage subscription pays a checkout; the old one ends with its last server",
		async () => {
			const w = await world("usage");
			const offered = await w.offer();
			expect(offered.transfer?.payment).toMatchObject({
				interval: "hour",
				kind: "usage",
			});
			const accepted = await w.accept();
			expect(accepted.body.status).toBe("awaiting_payment");
			expect(methods(w.fake, "checkouts.create")[0]?.args).toMatchObject({
				externalCustomerId: w.target.id,
				products: [PRODUCTS.usage],
			});
			const paid = await payCheckout(w.fake, {
				checkoutId: "chk_t1",
				customer: w.target,
				productId: PRODUCTS.usage,
				serverId: w.id,
				subscriptionId: "sub_usage_new",
			});
			await w.webhooks.onSubscriptionActive?.(paid.active);

			const after = await w.doc();
			expect(after?.userId).toBe(w.target.id);
			expect(after?.billing?.subscriptionId).toBe("sub_usage_new");
			expect(after?.ownershipTransferSettlement ?? null).toBeNull();
			// The minutes up to the switch were billed to the old owner.
			expect(await UsageRecord.exists({ userId: w.owner.id })).not.toBeNull();
			// Nothing else used the old usage subscription: it ends at its
			// period end (its last usage is still invoiced), never refunded.
			expect(w.fake.state.subscriptions.get("sub_old")?.cancelAtPeriodEnd).toBe(
				true
			);
			expect(methods(w.fake, "refunds.create")).toHaveLength(0);
			expect(methods(w.fake, "subscriptions.revoke")).toHaveLength(0);
		}
	);

	itMongo(
		"usage: a target with a usage subscription joins it at once; the owner's other server keeps theirs",
		async () => {
			const w = await world("usage");
			// The old owner has another server on the same usage subscription.
			await createGameServer(w.owner.id, {
				billing: { mode: "usage", subscriptionId: "sub_old" },
				status: "hibernated",
			});
			// The target already pays through a usage subscription.
			await createGameServer(w.target.id, {
				billing: {
					mode: "usage",
					polarCustomerId: "cus_target",
					subscriptionId: "sub_target",
				},
				status: "hibernated",
			});
			w.fake.state.subscriptions.set("sub_target", {
				cancelAtPeriodEnd: false,
				currentPeriodEnd: new Date(Date.now() + 20 * DAY),
				customerId: "cus_target",
				endedAt: null,
				id: "sub_target",
				productId: PRODUCTS.usage,
				status: "active",
			});
			await w.offer();
			const accepted = await w.accept();
			expect(accepted.status).toBe(200);
			expect(accepted.body).toEqual({ serverId: w.id, status: "completed" });
			expect(methods(w.fake, "checkouts.create")).toHaveLength(0);

			const after = await w.doc();
			expect(after?.userId).toBe(w.target.id);
			expect(after?.billing).toMatchObject({
				checkoutId: null,
				polarCustomerId: "cus_target",
				subscriptionId: "sub_target",
			});
			expect(after?.ownershipTransferSettlement ?? null).toBeNull();
			// The old subscription still pays for the owner's other server.
			expect(w.fake.state.subscriptions.get("sub_old")?.cancelAtPeriodEnd).toBe(
				false
			);
			expect(methods(w.fake, "subscriptions.update")).toHaveLength(0);
		}
	);
});
