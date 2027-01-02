import { expect } from "@playwright/test";

import { withDb } from "../../src/lib/db";
import { deleteServer } from "../../src/lib/servers";
import { expectPolarPage, pay } from "../../src/polar/checkout-page";
import { readSetup } from "../../src/polar/run";
import {
	createPaidServer,
	test,
	WEBHOOK_TIMEOUT_MS,
} from "../../src/polar/scenario";

test("a server deleted before its checkout is paid: the payment is refunded and the subscription ended (#265)", async ({
	account: _account,
	api,
	page,
	polar,
}) => {
	// Medium has a fixed price in this run: a $0 order has nothing to refund.
	const { checkoutUrl, id } = await createPaidServer(api, "ember");
	await page.goto(checkoutUrl);
	await expectPolarPage(page);
	await deleteServer(api, id);
	await pay(page, polar);

	await expect
		.poll(async () => (await polar.subscriptions(id))[0]?.status, {
			message: "the subscription at Polar",
			timeout: WEBHOOK_TIMEOUT_MS,
		})
		.toBe("canceled");
	const subscription = await polar.subscription(id);
	expect(subscription.product_id).toBe(readSetup().products.ember);
	await expect
		.poll(async () => (await polar.orders(subscription.id))[0]?.status, {
			message: "the order at Polar",
			timeout: WEBHOOK_TIMEOUT_MS,
		})
		.toBe("refunded");
	const [order, ...moreOrders] = await polar.orders(subscription.id);
	expect(moreOrders).toEqual([]);
	expect(order?.net_amount).toBeGreaterThan(0);
	expect(order?.refunded_amount).toBe(order?.net_amount);
	expect(await polar.refunds(subscription.id)).toEqual([
		{ amount: order?.net_amount, order_id: order?.id, status: "succeeded" },
	]);

	// An event before the paid order ends the subscription and has its own entry.
	const entry = () =>
		withDb((db) =>
			db.collection("activity_log").findOne({
				"metadata.refundedCents": { $exists: true },
				"metadata.subscriptionId": subscription.id,
				type: "billing.revoked",
			})
		);
	await expect
		.poll(async () => (await entry())?.metadata.refundedCents, {
			message: "the refund in the server's activity",
			timeout: WEBHOOK_TIMEOUT_MS,
		})
		.toBe(order?.net_amount);
});
