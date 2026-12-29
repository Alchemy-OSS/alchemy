import { describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { AutoTopUpInput } from "@alchemy/shared/credits-top-up";

import {
	TOP_UP_COOLDOWN_MS,
	TOP_UP_RESUME_AFTER_MS,
} from "../src/credits/auto-top-up";
import {
	createTestCredits,
	FakePolarCredits,
	polarError,
	TEST_PACK_PRODUCTS,
	type TestCreditsOptions,
} from "./helpers/credits-fakes";
import { FakePolarTopUps } from "./helpers/credits-top-up-fakes";

/**
 * Auto top-up (#80): it charges a saved payment method, so it needs the
 * customer's consent, stops at their monthly limit, never runs twice at
 * once, and never charges again after a refusal or an unclear answer
 * without looking at the order it already made.
 */

const ACCOUNT = "user-1";
/** Below the threshold of `SETTINGS`. */
const LOW_MC = 10_000;

const SETTINGS: AutoTopUpInput = {
	consent: true,
	enabled: true,
	monthlyCapCents: 5000,
	packId: "pack-1000",
	thresholdCredits: 200,
};
const OFF: AutoTopUpInput = {
	enabled: false,
	monthlyCapCents: 5000,
	packId: "pack-1000",
	thresholdCredits: 200,
};

const CHECKOUTS = {
	checkouts: {
		create: () => Promise.reject(new Error("no checkout in these tests")),
	},
} as unknown as { checkouts: Pick<PolarClient["checkouts"], "create"> };

function world(options: TestCreditsOptions = {}) {
	const polar = new FakePolarCredits();
	const topUps = new FakePolarTopUps(polar);
	const made = createTestCredits({
		checkouts: CHECKOUTS,
		polar,
		products: TEST_PACK_PRODUCTS,
		topUps,
		...options,
	});
	const { autoTopUp } = made.credits;
	return {
		...made,
		autoTopUp,
		polar,
		/** The balance falls below the threshold and is looked at. */
		async runLow() {
			made.store.seed(ACCOUNT, LOW_MC, made.clock.now());
			await autoTopUp.check(ACCOUNT);
		},
		topUps,
	};
}

/** Lets work started in the background end (the fakes only use promises). */
function settled(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

describe("turning auto top-up on", () => {
	test("it starts off and a low balance charges nothing", async () => {
		const { autoTopUp, runLow, topUps } = world();
		expect(await autoTopUp.view(ACCOUNT)).toMatchObject({
			available: true,
			enabled: false,
			lastTopUpAt: null,
			spentCents: 0,
		});
		await runLow();
		expect(topUps.orders.size).toBe(0);
	});

	test("needs the consent in the same request", async () => {
		const { autoTopUp, autoTopUps } = world();
		for (const consent of [undefined, false]) {
			await expect(
				autoTopUp.save(ACCOUNT, { ...SETTINGS, consent })
			).rejects.toMatchObject({ code: "auto_top_up_consent_required" });
		}
		expect(autoTopUps.records.size).toBe(0);
	});

	test("refuses a limit below the price of one pack and an unknown pack", async () => {
		const { autoTopUp } = world();
		await expect(
			autoTopUp.save(ACCOUNT, {
				...SETTINGS,
				monthlyCapCents: 2000,
				packId: "pack-2500",
			})
		).rejects.toMatchObject({ code: "auto_top_up_cap_too_low" });
		await expect(
			autoTopUp.save(ACCOUNT, { ...SETTINGS, packId: "pack-1" })
		).rejects.toMatchObject({ code: "credit_pack_unavailable" });
	});

	test("cannot be turned on where the site does not offer it, only off", async () => {
		for (const options of [
			{ topUps: null },
			{ products: {} },
			{ billingEnabled: false },
		]) {
			const { autoTopUp } = world(options);
			expect((await autoTopUp.view(ACCOUNT)).available).toBe(false);
			await expect(autoTopUp.save(ACCOUNT, SETTINGS)).rejects.toMatchObject({
				code: "auto_top_up_unavailable",
			});
			expect((await autoTopUp.save(ACCOUNT, OFF)).enabled).toBe(false);
		}
	});
});

describe("topping up", () => {
	test("buys one pack when the balance is low", async () => {
		const { autoTopUp, clock, polar, runLow, topUps } = world();
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await runLow();
		expect(topUps.paidOrders).toBe(1);
		expect(topUps.orders.get("order-1")?.request).toMatchObject({
			accountId: ACCOUNT,
			packId: "pack-1000",
			priceCents: 1000,
		});
		expect(polar.balanceOf(ACCOUNT)).toBe(1000);
		expect(await autoTopUp.view(ACCOUNT)).toMatchObject({
			lastTopUpAt: clock.now().toISOString(),
			pausedReason: null,
			spentCents: 1000,
		});
	});

	test("starts by itself after a balance read", async () => {
		const { autoTopUp, credits, topUps } = world();
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await credits.wallet.refresh(ACCOUNT);
		await settled();
		expect(topUps.paidOrders).toBe(1);
	});

	test("buys nothing above the threshold or with an unpaid invoice", async () => {
		const enough = world();
		await enough.autoTopUp.save(ACCOUNT, SETTINGS);
		enough.store.seed(ACCOUNT, 200_000, enough.clock.now());
		await enough.autoTopUp.check(ACCOUNT);
		expect(enough.topUps.orders.size).toBe(0);

		const unpaid = world({ unpaid: new Set([ACCOUNT]) });
		await unpaid.autoTopUp.save(ACCOUNT, SETTINGS);
		await unpaid.runLow();
		expect(unpaid.topUps.orders.size).toBe(0);
	});

	test("parallel checks buy one pack", async () => {
		const { autoTopUp, clock, store, topUps } = world();
		await autoTopUp.save(ACCOUNT, SETTINGS);
		store.seed(ACCOUNT, LOW_MC, clock.now());
		await Promise.all(
			Array.from({ length: 10 }, () => autoTopUp.check(ACCOUNT))
		);
		expect(topUps.orders.size).toBe(1);
		expect(topUps.chargeCalls).toHaveLength(1);
	});

	test("waits after a paid one, then may buy again", async () => {
		const { autoTopUp, clock, runLow, topUps } = world();
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await runLow();
		clock.advance(TOP_UP_COOLDOWN_MS - 1);
		await runLow();
		expect(topUps.paidOrders).toBe(1);
		clock.advance(1);
		await runLow();
		expect(topUps.paidOrders).toBe(2);
	});

	test("stops at the monthly limit until the next month", async () => {
		const { autoTopUp, clock, runLow, topUps } = world();
		await autoTopUp.save(ACCOUNT, { ...SETTINGS, monthlyCapCents: 2500 });
		for (let round = 0; round < 6; round += 1) {
			await runLow();
			clock.advance(TOP_UP_COOLDOWN_MS);
		}
		expect(topUps.paidOrders).toBe(2);
		expect((await autoTopUp.view(ACCOUNT)).spentCents).toBe(2000);

		clock.set("2027-01-01T00:00:00.000Z");
		expect((await autoTopUp.view(ACCOUNT)).spentCents).toBe(0);
		await runLow();
		expect(topUps.paidOrders).toBe(3);
		expect((await autoTopUp.view(ACCOUNT)).spentCents).toBe(1000);
	});

	test("saving the settings again does not reset the month", async () => {
		const { autoTopUp, clock, runLow, topUps } = world();
		const capped = { ...SETTINGS, monthlyCapCents: 1000 };
		await autoTopUp.save(ACCOUNT, capped);
		await runLow();
		clock.advance(TOP_UP_COOLDOWN_MS);
		await autoTopUp.save(ACCOUNT, OFF);
		await autoTopUp.save(ACCOUNT, capped);
		await runLow();
		expect(topUps.paidOrders).toBe(1);
	});

	test("a paid top-up that added no credits pauses instead of buying again", async () => {
		const { autoTopUp, clock, runLow, topUps } = world();
		topUps.addsCredits = false;
		await autoTopUp.save(ACCOUNT, SETTINGS);
		for (let round = 0; round < 4; round += 1) {
			await runLow();
			clock.advance(TOP_UP_COOLDOWN_MS);
		}
		expect(topUps.paidOrders).toBe(1);
		expect((await autoTopUp.view(ACCOUNT)).pausedReason).toBe("pack_problem");
	});
});

describe("a refused charge", () => {
	test("pauses, counts nothing and is not tried again by itself", async () => {
		const { autoTopUp, clock, polar, runLow, topUps } = world();
		topUps.onCharge = () =>
			Promise.resolve({ reason: "payment_failed", status: "refused" });
		await autoTopUp.save(ACCOUNT, SETTINGS);
		for (let round = 0; round < 4; round += 1) {
			await runLow();
			clock.advance(TOP_UP_COOLDOWN_MS);
		}
		expect(topUps.chargeCalls).toHaveLength(1);
		expect(polar.balanceOf(ACCOUNT)).toBe(0);
		expect(await autoTopUp.view(ACCOUNT)).toMatchObject({
			enabled: true,
			lastTopUpAt: null,
			pausedReason: "payment_failed",
			spentCents: 0,
		});

		// The customer agrees again: one new order.
		topUps.onCharge = null;
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await settled();
		expect(topUps.paidOrders).toBe(1);
		expect((await autoTopUp.view(ACCOUNT)).pausedReason).toBeNull();
	});

	test("pauses when Polar refuses the order itself", async () => {
		const { autoTopUp, runLow, topUps } = world();
		topUps.onCreate = () =>
			Promise.resolve({ reason: "not_enabled_by_polar", status: "refused" });
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await runLow();
		expect(topUps.chargeCalls).toHaveLength(0);
		expect(await autoTopUp.view(ACCOUNT)).toMatchObject({
			pausedReason: "not_enabled_by_polar",
			spentCents: 0,
		});
	});
});

describe("an unclear answer", () => {
	test("that did take the money is settled without a second charge", async () => {
		const { autoTopUp, clock, polar, runLow, topUps } = world();
		topUps.onCharge = (orderId) => {
			topUps.pay(orderId);
			return Promise.reject(polarError(504));
		};
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await runLow();
		// Still counted, and still running.
		expect((await autoTopUp.view(ACCOUNT)).spentCents).toBe(1000);
		await runLow();
		expect(topUps.chargeCalls).toHaveLength(1);

		clock.advance(TOP_UP_RESUME_AFTER_MS);
		await runLow();
		expect(topUps.chargeCalls).toHaveLength(1);
		expect(topUps.orders.size).toBe(1);
		expect(polar.balanceOf(ACCOUNT)).toBe(1000);
		expect((await autoTopUp.view(ACCOUNT)).lastTopUpAt).not.toBeNull();
	});

	test("that took no money charges the same order again, once", async () => {
		const { autoTopUp, clock, runLow, store, topUps } = world();
		topUps.onCharge = () => Promise.reject(polarError(503));
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await runLow();
		topUps.onCharge = null;
		clock.advance(TOP_UP_RESUME_AFTER_MS);
		store.seed(ACCOUNT, LOW_MC, clock.now());
		await Promise.all(
			Array.from({ length: 5 }, () => autoTopUp.check(ACCOUNT))
		);
		expect(topUps.chargeCalls).toEqual(["order-1", "order-1"]);
		expect(topUps.paidOrders).toBe(1);
		expect((await autoTopUp.view(ACCOUNT)).spentCents).toBe(1000);
	});
});

describe("ending the consent", () => {
	test("while the order is made leaves it unpaid", async () => {
		const { autoTopUp, runLow, topUps } = world();
		topUps.onCreate = async () => {
			await autoTopUp.save(ACCOUNT, OFF);
			return null;
		};
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await runLow();
		expect(topUps.orders.size).toBe(1);
		expect(topUps.chargeCalls).toHaveLength(0);
		expect((await autoTopUp.view(ACCOUNT)).spentCents).toBe(0);
	});

	test("after an unclear answer stops the retry", async () => {
		const { autoTopUp, clock, runLow, topUps } = world();
		topUps.onCharge = () => Promise.reject(polarError(503));
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await runLow();
		await autoTopUp.save(ACCOUNT, OFF);
		clock.advance(TOP_UP_RESUME_AFTER_MS);
		await runLow();
		expect(topUps.chargeCalls).toHaveLength(1);
		expect((await autoTopUp.view(ACCOUNT)).spentCents).toBe(0);
	});
});

describe("a refund", () => {
	test("pauses auto top-up, and an old one cannot undo a later consent", async () => {
		const { autoTopUp, clock, runLow, topUps } = world();
		await autoTopUp.save(ACCOUNT, SETTINGS);
		clock.advance(1000);
		const refundedAt = clock.now();
		await autoTopUp.pauseForRefund(ACCOUNT, refundedAt);
		await runLow();
		expect(topUps.orders.size).toBe(0);
		expect((await autoTopUp.view(ACCOUNT)).pausedReason).toBe(
			"payment_refunded"
		);

		clock.advance(1000);
		await autoTopUp.save(ACCOUNT, SETTINGS);
		await settled();
		await autoTopUp.pauseForRefund(ACCOUNT, refundedAt);
		expect((await autoTopUp.view(ACCOUNT)).pausedReason).toBeNull();
		expect(topUps.paidOrders).toBe(1);
	});
});
