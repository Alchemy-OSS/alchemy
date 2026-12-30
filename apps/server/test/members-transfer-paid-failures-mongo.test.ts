import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";

import { settleOwnershipTransfers } from "../src/billing/transfer-settlement";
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
 * Paid ownership transfers that go wrong, against MongoDB: a payment after
 * the offer was canceled, a payment by someone else than the target and a
 * refund Polar refuses. None leaves the server with two owners or nobody
 * paying; an orphaned payment is refunded and a failed settlement retried.
 */
const itMongo = registerMongoSuite({
	collections: ["user"],
	models: TRANSFER_MODELS,
});

describe("paid ownership transfer failures (MongoDB)", () => {
	itMongo(
		"a payment after the offer was canceled is refunded and moves nothing",
		async () => {
			const w = await world("subscription");
			await w.offer();
			await w.accept();
			const paid = await payCheckout(w.fake, {
				checkoutId: "chk_t1",
				customer: w.target,
				productId: PRODUCTS.spark,
				serverId: w.id,
				subscriptionId: "sub_late",
			});
			const canceled = await w.t.request(w.owner, "DELETE", w.path);
			expect(canceled.status).toBe(200);
			expect((await w.read(w.target)).outcome?.status).toBe("canceled");

			await w.webhooks.onOrderPaid?.(paid.order);
			await w.webhooks.onSubscriptionActive?.(paid.active);

			const after = await w.doc();
			expect(after?.userId).toBe(w.owner.id);
			expect(after?.billing?.subscriptionId).toBe("sub_old");
			// The late payment came back in full and its subscription ended.
			expect(w.fake.state.orders.get("ord_sub_late")?.refundedAmount).toBe(
				SPARK_CENTS
			);
			expect(w.fake.state.subscriptions.get("sub_late")?.status).toBe(
				"canceled"
			);
			// The old owner's subscription was left alone.
			expect(w.fake.state.orders.get("ord_old")?.refundedAmount).toBe(0);
			expect(w.fake.state.subscriptions.get("sub_old")?.status).toBe("active");
			expect(
				await ActivityLog.countDocuments({ type: "billing.transfer_refunded" })
			).toBeGreaterThanOrEqual(1);
		}
	);

	itMongo(
		"a plan change after the checkout was opened: refunded, and the offer is open again (#230)",
		async () => {
			const w = await world("subscription");
			await w.offer();
			await w.accept();
			const paid = await payCheckout(w.fake, {
				checkoutId: "chk_t1",
				customer: w.target,
				productId: PRODUCTS.spark,
				serverId: w.id,
				subscriptionId: "sub_stale",
			});
			await GameServer.updateOne({ _id: w.id }, { $set: { planId: "ember" } });
			await w.webhooks.onOrderPaid?.(paid.order);

			const after = await w.doc();
			expect(after?.userId).toBe(w.owner.id);
			expect(after?.planId).toBe("ember");
			expect(after?.billing?.subscriptionId).toBe("sub_old");
			expect(w.fake.state.orders.get("ord_sub_stale")?.refundedAmount).toBe(
				SPARK_CENTS
			);
			expect(w.fake.state.subscriptions.get("sub_stale")?.status).toBe(
				"canceled"
			);
			// Still offered to the target, without the checkout of the old plan.
			expect(after?.ownershipTransfer?.toUserId).toBe(w.target.id);
			expect(after?.ownershipTransfer?.checkoutId ?? null).toBeNull();
			expect((await w.read(w.target)).transfer?.payment?.status).toBe(
				"offered"
			);
			expect(
				await ActivityLog.countDocuments({
					message: { $regex: "The offer is open again" },
				})
			).toBe(1);

			// Back on a plan on sale here, accepting opens a new checkout.
			await GameServer.updateOne({ _id: w.id }, { $set: { planId: "spark" } });
			const again = await w.accept();
			expect(again.body.checkoutUrl).toBe("https://polar.test/chk_t2");
			// An open checkout of another plan is not handed out again either.
			await GameServer.updateOne(
				{ _id: w.id },
				{ $set: { "ownershipTransfer.planId": "ember" } }
			);
			expect((await w.accept()).body.checkoutUrl).toBe(
				"https://polar.test/chk_t3"
			);
		}
	);

	itMongo("a payment by someone else than the target is refunded", async () => {
		const w = await world("subscription");
		await w.offer();
		await w.accept();
		// A stranger cannot accept an offer made to someone else.
		expect((await w.accept(w.stranger)).status).toBe(409);
		const paid = await payCheckout(w.fake, {
			checkoutId: "chk_t1",
			customer: w.stranger,
			productId: PRODUCTS.spark,
			serverId: w.id,
			subscriptionId: "sub_stranger",
		});
		await w.webhooks.onOrderPaid?.(paid.order);

		const after = await w.doc();
		expect(after?.userId).toBe(w.owner.id);
		expect(after?.billing?.subscriptionId).toBe("sub_old");
		// The offer to the target is still waiting for their payment.
		expect(after?.ownershipTransfer?.status).toBe("awaiting_payment");
		expect(w.fake.state.orders.get("ord_sub_stranger")?.refundedAmount).toBe(
			SPARK_CENTS
		);
		expect(w.fake.state.subscriptions.get("sub_stranger")?.status).toBe(
			"canceled"
		);
	});

	itMongo(
		"a refund that fails leaves one owner and a payer, and is retried once",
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
			w.fake.state.failRefunds = true;
			// Polar gets an error and delivers the event again later.
			await expect(
				w.webhooks.onOrderPaid?.(paid.order) as Promise<unknown>
			).rejects.toThrow("Polar refused the refund");

			let after = await w.doc();
			// One owner, the new one, paid by their subscription.
			expect(after?.userId).toBe(w.target.id);
			expect(after?.billing?.subscriptionId).toBe("sub_new");
			// The old owner's subscription still runs until it is settled.
			expect(after?.ownershipTransferSettlement).toMatchObject({
				fromUserId: w.owner.id,
				lastError: "Polar refused the refund",
				oldSubscriptionId: "sub_old",
			});
			// It no longer renews though (#232).
			expect(w.fake.state.subscriptions.get("sub_old")).toMatchObject({
				cancelAtPeriodEnd: true,
				status: "active",
			});
			expect(methods(w.fake, "subscriptions.revoke")).toHaveLength(0);
			// A new handover cannot start before it is settled.
			expect(
				(
					await w.t.request(w.target, "POST", w.path, {
						confirmName: "Test server",
						memberId: "000000000000000000000000",
					})
				).status
			).toBe(409);

			w.fake.state.failRefunds = false;
			// The maintenance loop retries it; a replay afterwards does nothing.
			expect(await settleOwnershipTransfers(w.fake.polar)).toBe(1);
			await w.webhooks.onOrderPaid?.(paid.order);

			after = await w.doc();
			expect(after?.ownershipTransferSettlement ?? null).toBeNull();
			expect(after?.userId).toBe(w.target.id);
			const old = w.fake.state.orders.get("ord_old");
			expect(old?.refundedAmount).toBeGreaterThan(0);
			expect(old?.refundedAmount).toBeLessThan(SPARK_CENTS);
			expect(w.fake.state.subscriptions.get("sub_old")?.status).toBe(
				"canceled"
			);
			// The failed attempt plus exactly one successful refund.
			const sent = methods(w.fake, "refunds.create");
			expect(sent).toHaveLength(2);
			expect(sent[0]?.args.amount).toBe(sent[1]?.args.amount);
			expect(w.fake.state.orders.get("ord_sub_new")?.refundedAmount).toBe(0);
		}
	);
});
