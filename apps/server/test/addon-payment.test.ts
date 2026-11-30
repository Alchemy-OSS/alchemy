import { describe, expect, test } from "bun:test";
import {
	ADDON_CREDITS_GRACE_DAYS,
	ADDON_PRICES,
} from "@alchemy/shared/addon-prices";

import {
	type AddonBillingState,
	type AddonPayer,
	AddonPayment,
	type AddonPaymentDeps,
	addMonthsUtc,
	applyRenewalStep,
	type CreditsSubscription,
	MemoryAddonCreditsStore,
	NotConnectedWallet,
	quoteAddon,
	renewalStep,
	resourceAddonUnits,
	ServerRecordBillingState,
	type Wallet,
	type WalletDebitResult,
} from "../src/addons/payment";
import { ApiHttpError } from "../src/lib/errors";

const MYSQL = ADDON_PRICES["database-mysql"].monthlyCents;
const PAYER: AddonPayer = { accountId: "acct_1", serverId: "srv_1" };
const DAY = 24 * 60 * 60 * 1000;

/** The error code and status a call refuses with. */
async function refusal(run: () => unknown): Promise<string> {
	try {
		await run();
	} catch (error) {
		expect(error).toBeInstanceOf(ApiHttpError);
		return `${(error as ApiHttpError).status} ${(error as ApiHttpError).code}`;
	}
	throw new Error("expected a refusal");
}

/** A wallet with a balance; the same idempotency key never charges twice. */
class FakeWallet implements Wallet {
	balanceCents: number;
	readonly debits: { cents: number; key: string }[] = [];
	/** Makes the next debit fail as if the credits were spent meanwhile. */
	failNextDebit = false;

	constructor(balanceCents: number) {
		this.balanceCents = balanceCents;
	}

	balance(): Promise<number> {
		return Promise.resolve(this.balanceCents);
	}

	debit(
		_accountId: string,
		cents: number,
		key: string
	): Promise<WalletDebitResult> {
		if (this.debits.some((debit) => debit.key === key)) {
			return Promise.resolve({ ok: true });
		}
		if (this.failNextDebit || cents > this.balanceCents) {
			this.failNextDebit = false;
			return Promise.resolve({ ok: false, reason: "insufficient" });
		}
		this.balanceCents -= cents;
		this.debits.push({ cents, key });
		return Promise.resolve({ ok: true });
	}

	refund(): Promise<void> {
		return Promise.resolve();
	}
}

function setup(wallet: Wallet, start = new Date("2027-01-31T10:00:00Z")) {
	const clock = { now: start };
	const units: [string, number][] = [];
	const switches: [string, boolean][] = [];
	const billingState: AddonBillingState = {
		setUnits: (_payer, addonId, count) => {
			units.push([addonId, count]);
			return Promise.resolve();
		},
	};
	const credits = new MemoryAddonCreditsStore();
	const deps: AddonPaymentDeps = {
		billingState,
		credits,
		now: () => clock.now,
		switchHandlerAddon: (_payer, addonId, on) => {
			switches.push([addonId, on]);
			return Promise.resolve();
		},
		wallet,
	};
	return { clock, credits, payment: new AddonPayment(deps), switches, units };
}

describe("quote", () => {
	test("prices the whole quantity, credits equal cents", () => {
		expect(quoteAddon("database-mysql", 3, "credits")).toMatchObject({
			creditsMonthly: MYSQL * 3,
			monthlyCents: MYSQL * 3,
			quantity: 3,
			unit: "database",
		});
		expect(quoteAddon("static-ip", 1, "plan")).toMatchObject({
			hourlyCents: 0.7,
			monthlyCents: 499,
		});
	});

	test("refuses unknown and included ids, bad quantities and more than the limit", async () => {
		expect(await refusal(() => quoteAddon("fastdl", 1, "plan"))).toBe(
			"404 not_found"
		);
		expect(await refusal(() => quoteAddon("custom-domain", 1, "plan"))).toBe(
			"404 not_found"
		);
		expect(await refusal(() => quoteAddon("database-mysql", 0, "plan"))).toBe(
			"400 bad_request"
		);
		expect(await refusal(() => quoteAddon("database-mysql", 1.5, "plan"))).toBe(
			"400 bad_request"
		);
		expect(await refusal(() => quoteAddon("discord-bot", 2, "plan"))).toBe(
			"400 bad_request"
		);
		const limit = ADDON_PRICES["database-mysql"].limits.maxPerServer;
		expect(
			await refusal(() => quoteAddon("database-mysql", limit + 1, "plan"))
		).toBe("409 addon_limit");
	});
});

describe("paying with the plan", () => {
	test("switches a handler add-on through its existing path", async () => {
		const { payment, switches, units } = setup(new NotConnectedWallet());
		await payment.start(PAYER, "static-ip", 1, "plan");
		await payment.stop(PAYER, "static-ip", "plan");
		expect(switches).toEqual([
			["static-ip", true],
			["static-ip", false],
		]);
		expect(units).toEqual([]);
	});

	test("records the billable units of a resource add-on and clears them on stop", async () => {
		const { payment, units } = setup(new NotConnectedWallet());
		const result = await payment.start(PAYER, "database-mysql", 2, "plan");
		await payment.stop(PAYER, "database-mysql", "plan");
		expect(result).toEqual({
			chargedCents: 0,
			mode: "plan",
			nextChargeAt: null,
		});
		expect(units).toEqual([
			["database-mysql", 2],
			["database-mysql", 0],
		]);
	});

	test("refuses to sell what the server record cannot hold yet", async () => {
		const state = new ServerRecordBillingState(() => false);
		expect(
			await refusal(() => state.setUnits(PAYER, "database-mysql", 1))
		).toBe("503 addon_billing_unavailable");
		const ready = new ServerRecordBillingState(() => true);
		// Account add-ons have no server record to bill on.
		expect(
			await refusal(() =>
				ready.setUnits(
					{ accountId: "acct_1", serverId: null },
					"priority-support",
					1
				)
			)
		).toBe("503 addon_billing_unavailable");
	});

	test("reads billable units from the record, ignoring anything that is not a count", () => {
		const record = {
			addonUnits: { "database-mysql": 2, "database-redis": "3", website: -1 },
		} as never;
		expect(resourceAddonUnits(record, "database-mysql")).toBe(2);
		expect(resourceAddonUnits(record, "database-redis")).toBe(0);
		expect(resourceAddonUnits(record, "website")).toBe(0);
		expect(resourceAddonUnits({}, "database-mysql")).toBe(0);
	});
});

describe("paying with credits", () => {
	test("answers wallet_unavailable until the wallet is connected and keeps nothing", async () => {
		const { credits, payment } = setup(new NotConnectedWallet());
		expect(
			await refusal(() => payment.start(PAYER, "database-mysql", 1, "credits"))
		).toBe("503 wallet_unavailable");
		expect(await credits.find(PAYER, "database-mysql")).toBeNull();
	});

	test("charges the first month once and books the next charge a month later", async () => {
		const wallet = new FakeWallet(10_000);
		const { credits, payment } = setup(wallet);
		const result = await payment.start(PAYER, "database-mysql", 2, "credits");
		expect(result).toEqual({
			chargedCents: MYSQL * 2,
			mode: "credits",
			// 31 Jan: the next charge is the last day of February.
			nextChargeAt: new Date("2027-02-28T10:00:00Z"),
		});
		expect(wallet.debits.map((debit) => debit.cents)).toEqual([MYSQL * 2]);
		expect(
			await refusal(() => payment.start(PAYER, "database-mysql", 2, "credits"))
		).toBe("409 addon_already_on");
		expect(wallet.debits).toHaveLength(1);
		expect((await credits.find(PAYER, "database-mysql"))?.status).toBe(
			"active"
		);
	});

	test("refuses with too few credits and keeps nothing", async () => {
		const wallet = new FakeWallet(MYSQL - 1);
		const { credits, payment } = setup(wallet);
		expect(
			await refusal(() => payment.start(PAYER, "database-mysql", 1, "credits"))
		).toBe("402 wallet_insufficient");
		expect(await credits.find(PAYER, "database-mysql")).toBeNull();
	});

	test("does not take credits for add-ons whose handler bills with the plan", async () => {
		const wallet = new FakeWallet(10_000);
		const { payment } = setup(wallet);
		expect(
			await refusal(() => payment.start(PAYER, "static-ip", 1, "credits"))
		).toBe("409 pay_mode_unavailable");
		expect(wallet.debits).toEqual([]);
	});

	test("stopping ends the charges", async () => {
		const wallet = new FakeWallet(10_000);
		const { clock, credits, payment } = setup(wallet);
		await payment.start(PAYER, "database-mysql", 1, "credits");
		await payment.stop(PAYER, "database-mysql", "credits");
		clock.now = new Date("2027-03-15T00:00:00Z");
		expect(await payment.renewDue(() => Promise.resolve())).toEqual([]);
		expect(wallet.debits).toHaveLength(1);
		expect((await credits.find(PAYER, "database-mysql"))?.status).toBe(
			"stopped"
		);
	});
});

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

describe("renewal pass", () => {
	test("charges a due add-on once, even when the pass runs twice", async () => {
		const wallet = new FakeWallet(10_000);
		const { clock, payment } = setup(wallet);
		await payment.start(PAYER, "database-mysql", 1, "credits");
		clock.now = new Date("2027-02-28T10:00:00Z");
		await payment.renewDue(() => Promise.resolve());
		await payment.renewDue(() => Promise.resolve());
		expect(wallet.debits.map((debit) => debit.cents)).toEqual([MYSQL, MYSQL]);
	});

	test("credits spent between the check and the debit mean payment needed, then removal after the grace days", async () => {
		const wallet = new FakeWallet(10_000);
		const { clock, credits, payment } = setup(wallet);
		await payment.start(PAYER, "database-mysql", 1, "credits");
		const due = new Date("2027-02-28T10:00:00Z");
		clock.now = due;
		wallet.failNextDebit = true;
		const removed: string[] = [];
		const onRemoved = (item: CreditsSubscription) => {
			removed.push(item.addonId);
			return Promise.resolve();
		};
		expect((await payment.renewDue(onRemoved))[0]?.action).toBe(
			"payment_needed"
		);
		expect((await credits.find(PAYER, "database-mysql"))?.status).toBe(
			"payment_needed"
		);
		wallet.balanceCents = 0;
		clock.now = new Date(due.getTime() + ADDON_CREDITS_GRACE_DAYS * DAY);
		expect((await payment.renewDue(onRemoved))[0]?.action).toBe("remove");
		expect(removed).toEqual(["database-mysql"]);
		expect(wallet.debits).toHaveLength(1);
	});
});
