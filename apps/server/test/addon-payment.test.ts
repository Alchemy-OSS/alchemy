import { describe, expect, test } from "bun:test";
import {
	ADDON_CREDITS_GRACE_DAYS,
	ADDON_PRICES,
} from "@alchemy/shared/addon-prices";

import { AddonChangeLock, memoryLockClaims } from "../src/addons/change-lock";
import {
	type CreditsSubscription,
	MemoryAddonCreditsStore,
} from "../src/addons/credits-renewal";
import { AddonPayment, type AddonPaymentDeps } from "../src/addons/payment";
import {
	type AddonBillingState,
	addonPlanTypeUnavailable,
} from "../src/addons/plan-billing";
import { type AddonPayer, quoteAddon } from "../src/addons/quote";
import {
	NotConnectedWallet,
	type Wallet,
	type WalletDebitResult,
} from "../src/addons/wallet";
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
	readonly refunds: { cents: number; key: string }[] = [];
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

	refund(_accountId: string, cents: number, key: string): Promise<void> {
		this.refunds.push({ cents, key });
		return Promise.resolve();
	}
}

/**
 * The port with a fake wallet, an in-memory credits store and a billing
 * state that records units (or answers with `setUnits`).
 */
function setup(
	wallet: Wallet,
	start = new Date("2027-01-31T10:00:00Z"),
	setUnits?: AddonBillingState["setUnits"]
) {
	const clock = { now: start };
	const units: [string, number][] = [];
	const switches: [string, boolean][] = [];
	const billingState: AddonBillingState = {
		setUnits:
			setUnits ??
			((_payer, addonId, count) => {
				units.push([addonId, count]);
				return Promise.resolve();
			}),
	};
	const credits = new MemoryAddonCreditsStore();
	const deps: AddonPaymentDeps = {
		billingState,
		credits,
		lock: new AddonChangeLock(memoryLockClaims()),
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

	test("a refusal of the billing state sells nothing", async () => {
		const { payment } = setup(new NotConnectedWallet(), undefined, () =>
			Promise.reject(addonPlanTypeUnavailable())
		);
		expect(
			await refusal(() => payment.start(PAYER, "database-mysql", 1, "plan"))
		).toBe("409 addon_plan_type_unavailable");
	});

	test("changes the billed units of a resource add-on, not of a switched one", async () => {
		const { payment, units } = setup(new NotConnectedWallet());
		await payment.start(PAYER, "database-mysql", 2, "plan");
		expect(
			await payment.setQuantity(PAYER, "database-mysql", 3, "plan")
		).toEqual({ chargedCents: 0, mode: "plan", nextChargeAt: null });
		expect(units.at(-1)).toEqual(["database-mysql", 3]);
		expect(
			await refusal(() => payment.setQuantity(PAYER, "static-ip", 1, "plan"))
		).toBe("409 addon_not_switchable");
	});
});

describe("per unit pricing (contract for resource add-ons)", () => {
	// The database branch bills each database: 5 units cost 5 times one.
	const UNITS = 5;

	test("the quote is the unit price times the units, in both ways", () => {
		const one = quoteAddon("database-mysql", 1, "plan");
		const five = quoteAddon("database-mysql", UNITS, "plan");
		expect(five.monthlyCents).toBe(one.monthlyCents * UNITS);
		expect(five.hourlyCents).toBeCloseTo(one.hourlyCents * UNITS, 10);
		expect(quoteAddon("database-mysql", UNITS, "credits").creditsMonthly).toBe(
			MYSQL * UNITS
		);
	});

	test("plan: the billing state receives every unit", async () => {
		const { payment, units } = setup(new NotConnectedWallet());
		await payment.start(PAYER, "database-mysql", UNITS, "plan");
		expect(units).toEqual([["database-mysql", UNITS]]);
	});

	test("credits: the first month and every renewal charge every unit", async () => {
		const wallet = new FakeWallet(100_000);
		const { clock, payment } = setup(wallet);
		await payment.start(PAYER, "database-mysql", UNITS, "credits");
		clock.now = new Date("2027-02-28T10:00:00Z");
		await payment.renewDue(() => Promise.resolve());
		expect(wallet.debits.map((debit) => debit.cents)).toEqual([
			MYSQL * UNITS,
			MYSQL * UNITS,
		]);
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

	test("two first purchases at once charge once (Security M5)", async () => {
		const wallet = new FakeWallet(10_000);
		const { credits, payment } = setup(wallet);
		const results = await Promise.allSettled([
			payment.start(PAYER, "database-mysql", 1, "credits"),
			payment.start(PAYER, "database-mysql", 1, "credits"),
		]);
		expect(results.map((result) => result.status).sort()).toEqual([
			"fulfilled",
			"rejected",
		]);
		const refused = results.find((result) => result.status === "rejected");
		expect((refused as PromiseRejectedResult).reason).toMatchObject({
			code: "busy",
			status: 409,
		});
		expect(wallet.debits).toHaveLength(1);
		expect((await credits.find(PAYER, "database-mysql"))?.quantity).toBe(1);
	});

	test("refunds the first month when the subscription cannot be saved", async () => {
		const wallet = new FakeWallet(10_000);
		const { clock, credits, payment } = setup(wallet);
		credits.save = () => Promise.reject(new Error("database down"));
		await expect(
			payment.start(PAYER, "database-mysql", 1, "credits")
		).rejects.toThrow("database down");
		expect(wallet.refunds).toEqual([
			{ cents: MYSQL, key: `${wallet.debits[0]?.key}:undo` },
		]);
		// The lock is given back: a later try runs and is charged again.
		credits.save = MemoryAddonCreditsStore.prototype.save.bind(credits);
		clock.now = new Date("2027-01-31T10:05:00Z");
		await payment.start(PAYER, "database-mysql", 1, "credits");
		expect(wallet.debits).toHaveLength(2);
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

describe("changing the quantity with credits", () => {
	test("charges the added units for the rest of the month, once", async () => {
		const wallet = new FakeWallet(100_000);
		// 31 Jan to 28 Feb (28 days); half way through.
		const { clock, payment } = setup(wallet);
		await payment.start(PAYER, "database-mysql", 1, "credits");
		clock.now = new Date("2027-02-14T10:00:00Z");
		const result = await payment.setQuantity(
			PAYER,
			"database-mysql",
			3,
			"credits"
		);
		expect(result.chargedCents).toBe(MYSQL);
		await payment.setQuantity(PAYER, "database-mysql", 3, "credits");
		expect(wallet.debits.map((debit) => debit.cents)).toEqual([MYSQL, MYSQL]);
	});

	test("refuses without enough credits and keeps the old quantity", async () => {
		const wallet = new FakeWallet(MYSQL);
		const { clock, credits, payment } = setup(wallet);
		await payment.start(PAYER, "database-mysql", 1, "credits");
		clock.now = new Date("2027-02-01T10:00:00Z");
		expect(
			await refusal(() =>
				payment.setQuantity(PAYER, "database-mysql", 2, "credits")
			)
		).toBe("402 wallet_insufficient");
		expect((await credits.find(PAYER, "database-mysql"))?.quantity).toBe(1);
	});

	test("refuses an add-on not paid with credits, or waiting for credits", async () => {
		const wallet = new FakeWallet(MYSQL);
		const { clock, credits, payment } = setup(wallet);
		expect(
			await refusal(() =>
				payment.setQuantity(PAYER, "database-mysql", 2, "credits")
			)
		).toBe("404 not_found");
		await payment.start(PAYER, "database-mysql", 1, "credits");
		clock.now = new Date("2027-02-28T10:00:00Z");
		await payment.renewDue(() => Promise.resolve());
		expect((await credits.find(PAYER, "database-mysql"))?.status).toBe(
			"payment_needed"
		);
		expect(
			await refusal(() =>
				payment.setQuantity(PAYER, "database-mysql", 2, "credits")
			)
		).toBe("402 wallet_insufficient");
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
