/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { GameServerDto } from "@alchemy/shared/api";
import { PLANS } from "@alchemy/shared/plans";

import { planDiff } from "./panel/plan-change";
import { planPriceLabel } from "./plans-view";
import {
	markTrialUpgrade,
	nothingToPay,
	planPaymentMode,
	readTrialUpgrade,
	TRIAL_UPGRADE_STEPS,
	trialPlan,
	trialUpgradeCopy,
	trialUpgradeNotice,
	trialUpgradePhase,
	trialUpgradeRuns,
	trialUpgradeStep,
	upgradeNeedsCheckout,
} from "./trial-upgrade";

const TRIAL = { deletionScheduledAt: null, freeHoursRemaining: 1 };
const FROM = PLANS.ember.id;
const TO = PLANS.blaze.id;

/** A trial server; `fields` make it one whose trial has ended. */
function server(fields: Partial<GameServerDto> = {}): GameServerDto {
	return {
		billing: { currentPeriodEnd: null, mode: "free", subscriptionId: null },
		id: "srv",
		pendingPlanId: null,
		planId: FROM,
		status: "active",
		statusMessage: null,
		trial: TRIAL,
		...fields,
	} as GameServerDto;
}

describe("what a trial upgrade costs, before the checkout (#275)", () => {
	const free = server({ trial: null });

	test("a trial goes by how the platform bills", () => {
		expect(planPaymentMode(server(), "subscription")).toBe("subscription");
		expect(planPaymentMode(server(), "usage")).toBe("usage");
		expect(planPaymentMode(server(), "free")).toBe("free");
		expect(planPaymentMode(free, "subscription")).toBe("free");
	});

	test("the checkout is announced where it will open", () => {
		expect(upgradeNeedsCheckout(server(), "subscription")).toBe(true);
		expect(upgradeNeedsCheckout(server(), "usage")).toBe(true);
		expect(upgradeNeedsCheckout(server(), "free")).toBe(false);
		expect(upgradeNeedsCheckout(server(), null)).toBe(false);
		expect(upgradeNeedsCheckout(free, "subscription")).toBe(false);
	});

	test('"Nothing to pay" is only said when it is true', () => {
		expect(nothingToPay(server(), "subscription")).toBe(false);
		expect(nothingToPay(server(), "usage")).toBe(false);
		// The catalog is not there yet: promise nothing.
		expect(nothingToPay(server(), null)).toBe(false);
		expect(nothingToPay(server(), "free")).toBe(true);
		expect(nothingToPay(free, "subscription")).toBe(true);
		expect(nothingToPay(free, null)).toBe(true);
	});

	test("the dialog names the price and the payment", () => {
		for (const mode of ["subscription", "usage"] as const) {
			const text = trialUpgradeNotice(server(), PLANS.blaze, mode);
			expect(text).toContain(planPriceLabel(PLANS.blaze, mode));
			expect(text).toContain("checkout");
			expect(text).toContain("free trial ends");
			expect(text).not.toContain("prorated");
		}
		expect(
			trialUpgradeNotice(
				server({ status: "hibernated" }),
				PLANS.blaze,
				"subscription"
			)
		).toContain("the next time it wakes");
	});

	test("the comparison goes up from nothing", () => {
		const rows = planDiff(trialPlan(PLANS.ember), PLANS.blaze, "subscription");
		expect(rows.at(-1)).toMatchObject({
			direction: "up",
			label: "Price",
			to: planPriceLabel(PLANS.blaze, "subscription"),
		});
		expect(rows.at(-1)?.from).not.toBe(
			planPriceLabel(PLANS.ember, "subscription")
		);
	});
});

describe("the page after the checkout of a trial upgrade (#276)", () => {
	test("waits for the payment while the trial runs", () => {
		for (const from of [null, FROM]) {
			for (const status of ["active", "hibernated"] as const) {
				const phase = trialUpgradePhase(server({ status }), from);
				expect(phase).toBe("paying");
			}
		}
		expect(trialUpgradeRuns("paying")).toBe(true);
		expect(trialUpgradeStep("paying")).toBe(-1);
		const waiting = trialUpgradeCopy(server(), "paying", false);
		expect(waiting.title).toBe("Confirming your payment…");
		expect(trialUpgradeCopy(server(), "paying", true).body).not.toBe(
			waiting.body
		);
	});

	test("then follows the server to its new plan", () => {
		for (const fields of [
			// Paid, but the change of plan is not recorded yet.
			{},
			{ pendingPlanId: TO },
			{ planId: TO, status: "waking" },
			{ pendingPlanId: TO, status: "hibernating" },
		] as Partial<GameServerDto>[]) {
			const paid = server({ trial: null, ...fields });
			expect(trialUpgradePhase(paid, FROM)).toBe("moving");
		}
		expect(trialUpgradeRuns("moving")).toBe(true);
		expect(TRIAL_UPGRADE_STEPS[trialUpgradeStep("moving")]).toBe(
			"Server on its new plan"
		);
		const moving = server({ pendingPlanId: TO, trial: null });
		expect(trialUpgradeCopy(moving, "moving", false).body).toContain(
			PLANS.blaze.name
		);
	});

	test("and says that the plan is on", () => {
		const paid = server({ planId: TO, trial: null });
		expect(trialUpgradePhase(paid, FROM)).toBe("done");
		expect(trialUpgradeRuns("done")).toBe(false);
		const copy = trialUpgradeCopy(paid, "done", false);
		expect(copy.title).toBe("Your plan is on");
		expect(copy.body).toContain(PLANS.blaze.name);
		const asleep = server({ planId: TO, status: "hibernated", trial: null });
		expect(trialUpgradePhase(asleep, FROM)).toBe("done");
		expect(trialUpgradeCopy(asleep, "done", false).body).toContain(
			"the next time it wakes"
		);
	});

	test("stops when the server could not start on the new plan", () => {
		const failed = server({ planId: TO, status: "error", trial: null });
		expect(trialUpgradePhase(failed, FROM)).toBe("failed");
		expect(trialUpgradeRuns("failed")).toBe(false);
	});

	test("every other payment keeps its own page", () => {
		expect(trialUpgradePhase(server({ trial: null }), null)).toBeNull();
		for (const status of ["pending_payment", "suspended", "deleted"] as const) {
			const other = server({ status, trial: null });
			expect(trialUpgradePhase(other, FROM)).toBeNull();
		}
	});

	test("the tab remembers the plan of the trial", () => {
		const items = new Map<string, string>();
		const storage = {
			getItem: (key: string) => items.get(key) ?? null,
			setItem: (key: string, value: string) => {
				items.set(key, value);
			},
		};
		expect(readTrialUpgrade("srv", storage)).toBeNull();
		markTrialUpgrade(server(), storage);
		expect(readTrialUpgrade("srv", storage)).toBe(FROM);
		expect(readTrialUpgrade("other", storage)).toBeNull();
	});

	test("works without storage", () => {
		const blocked = {
			getItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("denied");
			},
		};
		for (const storage of [null, blocked]) {
			markTrialUpgrade(server(), storage);
			expect(readTrialUpgrade("srv", storage)).toBeNull();
		}
	});
});
