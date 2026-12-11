import { describe, expect, test } from "bun:test";
import { transferRefundCents } from "../src/billing/transfer-settlement";
import {
	isTransferPayment,
	transferPaymentAction,
} from "../src/billing/transfer-webhooks";

/**
 * Decision helpers of paid ownership transfers that need no database:
 * the refund of the old owner's period and what a transfer payment does.
 * The flows are covered by `members-transfer-paid-mongo.test.ts`.
 */

describe("transfer refund of the old subscription", () => {
	// A 30 day period: 1 Nov to 1 Dec.
	const periodEnd = new Date("2026-12-01T00:00:00.000Z");
	const half = new Date("2026-11-16T00:00:00.000Z");

	test("the unused share of the plan's monthly price", () => {
		expect(
			transferRefundCents({
				at: half,
				monthlyCents: 1000,
				periodEnd,
				refundableCents: 1000,
			})
		).toBe(500);
	});

	test("never more than what is left to refund of the last payment", () => {
		expect(
			transferRefundCents({
				at: half,
				monthlyCents: 1000,
				periodEnd,
				refundableCents: 300,
			})
		).toBe(300);
		expect(
			transferRefundCents({
				at: half,
				monthlyCents: 1000,
				periodEnd,
				refundableCents: 0,
			})
		).toBe(0);
	});

	test("nothing once the period ended or without a known period", () => {
		expect(
			transferRefundCents({
				at: new Date("2026-12-02T00:00:00.000Z"),
				monthlyCents: 1000,
				periodEnd,
				refundableCents: 1000,
			})
		).toBe(0);
		expect(
			transferRefundCents({
				at: half,
				monthlyCents: 1000,
				periodEnd: null,
				refundableCents: 1000,
			})
		).toBe(0);
	});

	test("the whole price at the very start of the period", () => {
		expect(
			transferRefundCents({
				at: new Date("2026-11-01T00:00:00.000Z"),
				monthlyCents: 1299,
				periodEnd,
				refundableCents: 1299,
			})
		).toBe(1299);
	});
});

describe("what a transfer payment does", () => {
	const transfer = {
		checkoutId: "chk-1",
		id: "t-1",
		status: "awaiting_payment",
		toUserId: "u-target",
	};
	const event = {
		checkoutId: "chk-1",
		externalCustomerId: "u-target",
		subscriptionId: "sub-new",
		transferId: "t-1",
	};
	const action = (
		input: Partial<Parameters<typeof transferPaymentAction>[0]> = {}
	) =>
		transferPaymentAction({
			bound: false,
			event,
			settlementCheckoutId: null,
			transfer,
			...input,
		});

	test("the payment of the pending transfer by its target moves it", () => {
		expect(action()).toBe("switch");
	});

	test("a replay after the move ends the old billing again, then passes", () => {
		expect(action({ settlementCheckoutId: "chk-1", transfer: null })).toBe(
			"settle"
		);
		// Settled: the subscription pays for the server now (a renewal).
		expect(action({ bound: true, transfer: null })).toBe("pass");
	});

	test("canceled, expired or replaced checkouts are refunded", () => {
		expect(action({ transfer: null })).toBe("refund");
		expect(action({ transfer: { ...transfer, checkoutId: "chk-2" } })).toBe(
			"refund"
		);
		expect(action({ transfer: { ...transfer, id: "t-2" } })).toBe("refund");
		expect(action({ transfer: { ...transfer, status: "offered" } })).toBe(
			"refund"
		);
	});

	test("a payment by someone else than the target is refunded", () => {
		expect(
			action({ event: { ...event, externalCustomerId: "u-stranger" } })
		).toBe("refund");
		expect(action({ event: { ...event, externalCustomerId: null } })).toBe(
			"refund"
		);
	});

	test("without a checkout or a subscription nothing moves", () => {
		expect(action({ event: { ...event, subscriptionId: null } })).toBe(
			"refund"
		);
		expect(
			action({
				event: { ...event, checkoutId: null },
				transfer: { ...transfer, checkoutId: null },
			})
		).toBe("refund");
	});

	test("only metadata of kind transfer is a transfer payment", () => {
		expect(isTransferPayment({ kind: "transfer" })).toBe(true);
		expect(isTransferPayment(null, { kind: "transfer" })).toBe(true);
		expect(isTransferPayment({ kind: "plan_addon" })).toBe(false);
		expect(isTransferPayment(undefined, {})).toBe(false);
	});
});
