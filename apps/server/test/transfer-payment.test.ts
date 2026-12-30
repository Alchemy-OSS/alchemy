import { describe, expect, test } from "bun:test";
import {
	periodOrder,
	periodPaidCents,
	transferRefundCents,
} from "../src/billing/transfer-settlement";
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

	test("the unused share of what the last payment paid", () => {
		expect(
			transferRefundCents({
				at: half,
				paidCents: 1000,
				periodEnd,
				refundableCents: 1000,
			})
		).toBe(500);
	});

	test("never more than what is left to refund of the last payment", () => {
		expect(
			transferRefundCents({
				at: half,
				paidCents: 1000,
				periodEnd,
				refundableCents: 300,
			})
		).toBe(300);
		expect(
			transferRefundCents({
				at: half,
				paidCents: 1000,
				periodEnd,
				refundableCents: 0,
			})
		).toBe(0);
	});

	test("a discounted payment: the unused share of what was paid, not of the list price", () => {
		// The plan lists at 1000 a month; this period was paid 400 (a 60 % discount).
		expect(
			transferRefundCents({
				at: half,
				paidCents: 400,
				periodEnd,
				refundableCents: 400,
			})
		).toBe(200);
		// A quarter of the period left: a quarter of what was paid.
		expect(
			transferRefundCents({
				at: new Date("2026-11-23T12:00:00.000Z"),
				paidCents: 400,
				periodEnd,
				refundableCents: 400,
			})
		).toBe(100);
	});

	test("nothing once the period ended or without a known period", () => {
		expect(
			transferRefundCents({
				at: new Date("2026-12-02T00:00:00.000Z"),
				paidCents: 1000,
				periodEnd,
				refundableCents: 1000,
			})
		).toBe(0);
		expect(
			transferRefundCents({
				at: half,
				paidCents: 1000,
				periodEnd: null,
				refundableCents: 1000,
			})
		).toBe(0);
	});

	test("the whole price at the very start of the period", () => {
		expect(
			transferRefundCents({
				at: new Date("2026-11-01T00:00:00.000Z"),
				paidCents: 1299,
				periodEnd,
				refundableCents: 1299,
			})
		).toBe(1299);
	});
});

describe("what the last payment paid for the period (#231)", () => {
	const renewal = {
		billingReason: "subscription_cycle",
		items: [{ amount: 1000, proration: false }],
		netAmount: 1000,
	};

	test("the whole payment without a plan change on it", () => {
		expect(periodPaidCents(renewal)).toBe(1000);
		expect(periodPaidCents({ netAmount: 700 })).toBe(700);
	});

	test("not the difference of a plan change of the period before", () => {
		const items = [
			{ amount: 1000, proration: false },
			{ amount: 500, proration: true },
		];
		expect(periodPaidCents({ items, netAmount: 1500 })).toBe(1000);
		// A discount of half counts for both lines alike.
		expect(periodPaidCents({ items, netAmount: 750 })).toBe(500);
		// A move to a smaller plan left a credit on the invoice.
		expect(
			periodPaidCents({
				items: [
					{ amount: 1000, proration: false },
					{ amount: -400, proration: true },
				],
				netAmount: 600,
			})
		).toBe(1000);
	});

	test("an invoice of a plan change alone is not the period's payment", () => {
		const change = { billingReason: "subscription_update", netAmount: 500 };
		expect(periodOrder([change, renewal])).toBe(renewal);
		expect(periodOrder([change])).toBe(change);
		expect(periodOrder([])).toBeUndefined();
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
			everBound: false,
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

	test("a subscription that paid for a handover once is never refunded (Security HIGH)", () => {
		// The server moved on to someone else; this one ends at its period end.
		expect(action({ everBound: true, transfer: null })).toBe("pass");
		// Also while another handover of the server waits for its payment.
		expect(
			action({
				event: { ...event, checkoutId: "chk-old", subscriptionId: "sub-old" },
				everBound: true,
			})
		).toBe("pass");
		// A renewal of the new owner's subscription while its settlement runs.
		expect(
			action({ everBound: true, settlementCheckoutId: "chk-1", transfer: null })
		).toBe("settle");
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
