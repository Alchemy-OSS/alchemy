import { describe, expect, test } from "bun:test";
import { ADDON_PRICES } from "@alchemy/shared/addon-prices";

import {
	addMonthsUtc,
	applyRenewalStep,
	type CreditsSubscription,
	creditsQuantityChange,
	renewalStep,
} from "../src/addons/credits-renewal";

/** The monthly renewal and quantity changes of credit-paid add-ons (pure rules). */

const MYSQL = ADDON_PRICES["database-mysql"].monthlyCents;
const DAY = 24 * 60 * 60 * 1000;

describe("renewal rule", () => {
	const anchor = new Date("2027-01-31T10:00:00Z");
	const subscription: CreditsSubscription = {
		accountId: "acct_1",
		addonId: "database-mysql",
		anchor,
		nextChargeAt: addMonthsUtc(anchor, 1),
		paymentNeededSince: null,
		periodsCharged: 1,
		quantity: 1,
		serverId: "srv_1",
		status: "active",
	};

	test("charges on the anchor day, or the month's last day, without drifting", () => {
		expect(addMonthsUtc(anchor, 1).toISOString()).toBe(
			"2027-02-28T10:00:00.000Z"
		);
		expect(addMonthsUtc(anchor, 2).toISOString()).toBe(
			"2027-03-31T10:00:00.000Z"
		);
		expect(
			addMonthsUtc(new Date("2028-01-31T00:00:00Z"), 1).toISOString()
		).toBe("2028-02-29T00:00:00.000Z");
		expect(addMonthsUtc(anchor, 12).toISOString()).toBe(
			"2028-01-31T10:00:00.000Z"
		);
	});

	test("waits until due, then charges the next period with its own key", () => {
		const before = new Date("2027-02-28T09:59:59Z");
		expect(
			renewalStep({
				balanceCents: 0,
				monthlyCents: MYSQL,
				now: before,
				subscription,
			})
		).toEqual({ action: "wait", at: subscription.nextChargeAt });
		const due = new Date("2027-02-28T10:00:00Z");
		const step = renewalStep({
			balanceCents: MYSQL,
			monthlyCents: MYSQL,
			now: due,
			subscription,
		});
		expect(step).toMatchObject({
			action: "charge",
			cents: MYSQL,
			nextChargeAt: new Date("2027-03-31T10:00:00Z"),
			period: 1,
			periodStart: subscription.nextChargeAt,
		});
		const next = applyRenewalStep(subscription, step);
		expect(next).toMatchObject({ periodsCharged: 2, status: "active" });
		const again = renewalStep({
			balanceCents: MYSQL,
			monthlyCents: MYSQL,
			now: new Date("2027-03-31T10:00:00Z"),
			subscription: next,
		});
		expect(again.action === "charge" && again.idempotencyKey).not.toBe(
			step.action === "charge" && step.idempotencyKey
		);
	});

	test("at zero balance: payment needed, data kept for the grace days, then removed", () => {
		const due = new Date("2027-02-28T10:00:00Z");
		const first = renewalStep({
			balanceCents: MYSQL - 1,
			graceDays: 7,
			monthlyCents: MYSQL,
			now: due,
			subscription,
		});
		expect(first).toEqual({
			action: "payment_needed",
			graceEndsAt: new Date(due.getTime() + 7 * DAY),
			since: due,
		});
		const waiting = applyRenewalStep(subscription, first);
		expect(waiting.status).toBe("payment_needed");
		// Still inside the grace days: the same deadline.
		const later = renewalStep({
			balanceCents: 0,
			graceDays: 7,
			monthlyCents: MYSQL,
			now: new Date(due.getTime() + 6 * DAY),
			subscription: waiting,
		});
		expect(later).toEqual(first);
		expect(
			renewalStep({
				balanceCents: 0,
				graceDays: 7,
				monthlyCents: MYSQL,
				now: new Date(due.getTime() + 7 * DAY),
				subscription: waiting,
			})
		).toEqual({ action: "remove" });
	});

	test("credits added during the grace days pay the missed period from its due date", () => {
		const due = new Date("2027-02-28T10:00:00Z");
		const waiting: CreditsSubscription = {
			...subscription,
			paymentNeededSince: due,
			status: "payment_needed",
		};
		const step = renewalStep({
			balanceCents: MYSQL,
			monthlyCents: MYSQL,
			now: new Date(due.getTime() + 3 * DAY),
			subscription: waiting,
		});
		expect(step).toMatchObject({ action: "charge", periodStart: due });
		expect(applyRenewalStep(waiting, step)).toMatchObject({
			nextChargeAt: new Date("2027-03-31T10:00:00Z"),
			paymentNeededSince: null,
			status: "active",
		});
	});

	test("a stopped add-on is never charged", () => {
		expect(
			renewalStep({
				balanceCents: 10_000,
				monthlyCents: MYSQL,
				now: new Date("2030-01-01T00:00:00Z"),
				subscription: { ...subscription, status: "stopped" },
			})
		).toEqual({ action: "none" });
	});
});

describe("quantity change", () => {
	// 1 Mar to 1 Apr: a 31 day period.
	const anchor = new Date("2027-03-01T00:00:00Z");
	const twoPaid: CreditsSubscription = {
		accountId: "acct_1",
		addonId: "database-mysql",
		anchor,
		nextChargeAt: addMonthsUtc(anchor, 1),
		paidQuantity: 2,
		paymentNeededSince: null,
		periodsCharged: 1,
		quantity: 2,
		serverId: "srv_1",
		status: "active",
	};

	test("added units pay their share of the rest of the period, rounded up", () => {
		const change = creditsQuantityChange({
			monthlyCents: 1000,
			// 10 of 31 days left.
			now: new Date(anchor.getTime() + 21 * DAY),
			quantity: 5,
			subscription: twoPaid,
		});
		expect(change.cents).toBe(Math.ceil((1000 * 3 * 10) / 31));
		expect(change.next).toMatchObject({ paidQuantity: 5, quantity: 5 });
	});

	test("fewer units cost nothing now, and adding them back in the period is already paid", () => {
		const fewer = creditsQuantityChange({
			monthlyCents: MYSQL,
			now: new Date(anchor.getTime() + 5 * DAY),
			quantity: 1,
			subscription: twoPaid,
		});
		expect(fewer.cents).toBe(0);
		expect(fewer.next).toMatchObject({ paidQuantity: 2, quantity: 1 });
		const back = creditsQuantityChange({
			monthlyCents: MYSQL,
			now: new Date(anchor.getTime() + 6 * DAY),
			quantity: 2,
			subscription: fewer.next,
		});
		expect(back.cents).toBe(0);
	});

	test("each paid level has its own idempotency key, so a retry never charges twice", () => {
		const now = new Date(anchor.getTime() + DAY);
		const three = creditsQuantityChange({
			monthlyCents: MYSQL,
			now,
			quantity: 3,
			subscription: twoPaid,
		});
		const retry = creditsQuantityChange({
			monthlyCents: MYSQL,
			now,
			quantity: 3,
			subscription: twoPaid,
		});
		const four = creditsQuantityChange({
			monthlyCents: MYSQL,
			now,
			quantity: 4,
			subscription: three.next,
		});
		expect(retry.idempotencyKey).toBe(three.idempotencyKey);
		expect(four.idempotencyKey).not.toBe(three.idempotencyKey);
	});

	test("the next renewal charges the new quantity in full", () => {
		const { next } = creditsQuantityChange({
			monthlyCents: MYSQL,
			now: new Date(anchor.getTime() + DAY),
			quantity: 1,
			subscription: twoPaid,
		});
		const step = renewalStep({
			balanceCents: 10_000,
			monthlyCents: MYSQL,
			now: next.nextChargeAt,
			subscription: next,
		});
		expect(step).toMatchObject({ action: "charge", cents: MYSQL });
		expect(applyRenewalStep(next, step).paidQuantity).toBe(1);
	});
});
