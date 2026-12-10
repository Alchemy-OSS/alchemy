import { describe, expect, test } from "bun:test";

import {
	failedUsageOrder,
	usageDeleteAction,
	usageJoinDecision,
} from "../src/billing/usage-account";

/**
 * Money review #4 and #12 (no database): the decisions of the one usage
 * subscription per account. The Mongo side is in
 * `usage-account-mongo.test.ts`.
 */

const USAGE_PRODUCT = "prod_usage";

describe("joining the account's usage subscription", () => {
	test("an active subscription on the usage product is joined", () => {
		expect(
			usageJoinDecision(
				{
					cancelAtPeriodEnd: false,
					productId: USAGE_PRODUCT,
					status: "active",
				},
				USAGE_PRODUCT
			)
		).toBe("join");
	});

	test("one set to end with its last server is renewed, then joined", () => {
		expect(
			usageJoinDecision(
				{ cancelAtPeriodEnd: true, productId: USAGE_PRODUCT, status: "active" },
				USAGE_PRODUCT
			)
		).toBe("renew_and_join");
	});

	test("a lapsed, ended or per-plan subscription is never joined", () => {
		for (const status of ["past_due", "unpaid", "canceled", "incomplete"]) {
			expect(
				usageJoinDecision(
					{ cancelAtPeriodEnd: false, productId: USAGE_PRODUCT, status },
					USAGE_PRODUCT
				)
			).toBe("checkout");
		}
		expect(
			usageJoinDecision(
				{ cancelAtPeriodEnd: false, productId: "prod_ember", status: "active" },
				USAGE_PRODUCT
			)
		).toBe("checkout");
	});
});

describe("deleting a server of a shared usage subscription", () => {
	test("the subscription stays while other servers use it", () => {
		expect(usageDeleteAction(2)).toBe("keep");
	});

	test("the last server ends it at the period end, not at once", () => {
		expect(usageDeleteAction(0)).toBe("end_at_period_end");
	});
});

describe("a failed usage order", () => {
	const voided = { paid: false, status: "void", subscriptionId: "sub_u" };

	test("a voided unpaid usage invoice counts as a failed payment", () => {
		expect(failedUsageOrder(voided, "usage")).toBe(true);
	});

	test("paid, pending, one-off and subscription-mode orders do not", () => {
		expect(failedUsageOrder({ ...voided, paid: true }, "usage")).toBe(false);
		expect(failedUsageOrder({ ...voided, status: "pending" }, "usage")).toBe(
			false
		);
		expect(failedUsageOrder({ ...voided, subscriptionId: null }, "usage")).toBe(
			false
		);
		expect(failedUsageOrder(voided, "subscription")).toBe(false);
	});
});
