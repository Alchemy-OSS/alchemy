import { describe, expect, test } from "bun:test";

import { WALLET_RECENT_CHARGES_KEPT } from "@alchemy/shared/credits";

import { chargeAddonMonth } from "../src/credits/addon-debit";
import {
	createTestCredits,
	polarError,
	TEST_CREDITS_CONFIG,
} from "./helpers/credits-fakes";

/**
 * The agent purchases `Wallet` port over the credits wallet, and the
 * monthly debit of a credit-paid add-on (30 Nov 2026). Amounts on the port
 * are whole cents, which are whole credits. In-memory stores, fake Polar,
 * hand clock.
 */

const ACCOUNT = "user-1";
const OTHER = "user-2";
const MINUTE = 60_000;

function addonMonth(at: Date, addonId = "static-ip") {
	return { accountId: ACCOUNT, addonId, at, serverId: "srv-1" };
}

describe("Wallet port: balance, debit, refund", () => {
	test("balance is the whole credits that can be spent now", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 25.75);
		expect(await credits.walletPort.balance(ACCOUNT)).toBe(25);
		await credits.walletPort.debit(ACCOUNT, 5, "order-1", "Credit pack");
		expect(await credits.walletPort.balance(ACCOUNT)).toBe(20);
	});

	test("balance is unknown with billing off, without a Polar port, or when Polar cannot be read", async () => {
		const off = createTestCredits({ billingEnabled: false });
		expect(await off.credits.walletPort.balance(ACCOUNT)).toBeNull();
		expect(off.polar?.readBalanceCalls).toBe(0);
		const unwired = createTestCredits({ polar: null });
		expect(await unwired.credits.walletPort.balance(ACCOUNT)).toBeNull();
		const down = createTestCredits();
		if (down.polar) {
			down.polar.failWith = polarError(503);
		}
		expect(await down.credits.walletPort.balance(ACCOUNT)).toBeNull();
	});

	test("a debit charges once per idempotency key and account", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		polar?.grant(OTHER, 100);
		const port = credits.walletPort;
		expect(await port.debit(ACCOUNT, 30, "order-1", "Server plan")).toEqual({
			duplicate: false,
			ok: true,
		});
		expect(await port.debit(ACCOUNT, 30, "order-1", "Server plan")).toEqual({
			duplicate: true,
			ok: true,
		});
		expect(await port.debit(OTHER, 30, "order-1", "Server plan")).toEqual({
			duplicate: false,
			ok: true,
		});
		expect(await port.balance(ACCOUNT)).toBe(70);
		await credits.outbox?.tick(clock.now());
		clock.advance(3 * MINUTE);
		expect(polar?.balanceOf(ACCOUNT)).toBe(70);
		expect(await port.balance(ACCOUNT)).toBe(70);
		const { charges } = await credits.wallet.recentCharges(ACCOUNT, 20);
		expect(charges).toEqual([
			expect.objectContaining({
				credits: 30,
				id: "purchase:user-1:order-1",
				kind: "purchase",
				label: "Server plan",
			}),
		]);
	});

	test("a debit key is still recognised after its charge left the recent list and Polar counted it", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 1000);
		const port = credits.walletPort;
		await port.debit(ACCOUNT, 5, "order-1", "Add-on");
		const newer = WALLET_RECENT_CHARGES_KEPT + 10;
		for (let index = 0; index < newer; index += 1) {
			await port.debit(ACCOUNT, 1, `later-${index}`, "Add-on");
		}
		await credits.outbox?.tick(clock.now());
		clock.advance(3 * MINUTE);
		await credits.wallet.refresh(ACCOUNT);
		expect(await port.debit(ACCOUNT, 5, "order-1", "Add-on")).toEqual({
			duplicate: true,
			ok: true,
		});
		const { charges } = await credits.wallet.recentCharges(ACCOUNT, 1);
		expect(charges[0]?.id).toBe(`purchase:user-1:later-${newer - 1}`);
		expect(await port.balance(ACCOUNT)).toBe(1000 - 5 - newer);
	});

	test("a debit larger than the spendable credits is refused and charges nothing", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 10);
		expect(
			await credits.walletPort.debit(ACCOUNT, 11, "order-1", "Server plan")
		).toEqual({ code: "wallet_insufficient", ok: false });
		polar?.consumed.set(ACCOUNT, 12);
		await credits.wallet.refresh(ACCOUNT);
		expect(
			await credits.walletPort.debit(ACCOUNT, 1, "order-2", "Server plan")
		).toEqual({ code: "wallet_insufficient", ok: false });
		expect((await credits.wallet.recentCharges(ACCOUNT, 20)).charges).toEqual(
			[]
		);
	});

	test("concurrent debits can never overspend the wallet", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		await credits.wallet.refresh(ACCOUNT);
		const results = await Promise.all(
			Array.from({ length: 5 }, (_, index) =>
				credits.walletPort.debit(ACCOUNT, 30, `order-${index}`, "Add-on")
			)
		);
		expect(results.filter((result) => result.ok)).toHaveLength(3);
		expect(await credits.walletPort.balance(ACCOUNT)).toBe(10);
	});

	test("a debit fails closed without a Polar port and is off with billing off", async () => {
		const unwired = createTestCredits({ polar: null });
		expect(
			await unwired.credits.walletPort.debit(ACCOUNT, 5, "order-1", "Add-on")
		).toEqual({ code: "credits_unavailable", ok: false });
		const off = createTestCredits({ billingEnabled: false });
		expect(
			await off.credits.walletPort.debit(ACCOUNT, 5, "order-1", "Add-on")
		).toEqual({ code: "billing_disabled", ok: false });
		expect(
			await off.credits.walletPort.refund(ACCOUNT, 5, "order-1", "Add-on")
		).toEqual({ code: "billing_disabled", ok: false });
		expect(off.polar?.readBalanceCalls).toBe(0);
		expect(off.polar?.refundCalls).toEqual([]);
	});

	test("amounts must be whole cents above zero", async () => {
		const { credits } = createTestCredits();
		for (const cents of [0, -5, 1.5, Number.NaN]) {
			await expect(
				credits.walletPort.debit(ACCOUNT, cents, "order-1", "Add-on")
			).rejects.toThrow(RangeError);
			await expect(
				credits.walletPort.refund(ACCOUNT, cents, "order-1", "Add-on")
			).rejects.toThrow(RangeError);
		}
	});

	test("a refund is a Polar manual credit with a deterministic external id, granted once", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 10);
		const port = credits.walletPort;
		expect(await port.refund(ACCOUNT, 7, "order-1", "Server failed")).toEqual({
			ok: true,
		});
		expect(await port.refund(ACCOUNT, 7, "order-1", "Server failed")).toEqual({
			ok: true,
		});
		expect(polar?.refundCalls).toEqual([
			{ accountId: ACCOUNT, externalId: "refund:user-1:order-1", units: 7 },
			{ accountId: ACCOUNT, externalId: "refund:user-1:order-1", units: 7 },
		]);
		expect(polar?.balanceOf(ACCOUNT)).toBe(17);
		expect(await port.balance(ACCOUNT)).toBe(17);
	});

	test("a refund Polar does not take is reported, so the same key can be retried", async () => {
		const { credits, polar } = createTestCredits();
		if (polar) {
			polar.failWith = polarError(502);
		}
		expect(
			await credits.walletPort.refund(ACCOUNT, 7, "order-1", "Server failed")
		).toEqual({ code: "credits_unavailable", ok: false });
		if (polar) {
			polar.failWith = null;
		}
		expect(
			await credits.walletPort.refund(ACCOUNT, 7, "order-1", "Server failed")
		).toEqual({ ok: true });
		expect(polar?.balanceOf(ACCOUNT)).toBe(7);
	});
});

describe("credit-paid add-on month", () => {
	test("is charged once per server and month, and again the next month", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 2000);
		const config = TEST_CREDITS_CONFIG;
		const december = clock.now();
		expect(
			await chargeAddonMonth(credits.wallet, config, addonMonth(december))
		).toBe("charged");
		clock.set("2026-12-20T08:00:00.000Z");
		expect(
			await chargeAddonMonth(credits.wallet, config, addonMonth(clock.now()))
		).toBe("duplicate");
		clock.set("2027-01-02T08:00:00.000Z");
		expect(
			await chargeAddonMonth(credits.wallet, config, addonMonth(clock.now()))
		).toBe("charged");
		await credits.outbox?.tick(clock.now());
		expect(polar?.balanceOf(ACCOUNT)).toBe(2000 - 2 * 499);
		const { charges } = await credits.wallet.recentCharges(ACCOUNT, 20);
		expect(charges.map((charge) => [charge.id, charge.label])).toEqual([
			[
				"addon:static-ip:srv-1:2027-01",
				"Static IP + wake-on-connect (2027-01)",
			],
			[
				"addon:static-ip:srv-1:2026-12",
				"Static IP + wake-on-connect (2026-12)",
			],
		]);
	});

	test("is refused when the wallet cannot pay a month", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 498);
		await expect(
			chargeAddonMonth(
				credits.wallet,
				TEST_CREDITS_CONFIG,
				addonMonth(clock.now())
			)
		).rejects.toMatchObject({
			code: "credits_empty",
			details: { neededCredits: 499, spendableCredits: 498 },
			status: 402,
		});
		expect((await credits.wallet.recentCharges(ACCOUNT, 20)).charges).toEqual(
			[]
		);
	});

	test("is refused for an add-on without a credit price", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 2000);
		await expect(
			chargeAddonMonth(
				credits.wallet,
				TEST_CREDITS_CONFIG,
				addonMonth(clock.now(), "extra-storage")
			)
		).rejects.toMatchObject({ code: "addon_not_credit_paid", status: 409 });
	});

	test("charges nothing and never calls Polar with billing off", async () => {
		const { clock, credits, polar } = createTestCredits({
			billingEnabled: false,
		});
		expect(
			await chargeAddonMonth(
				credits.wallet,
				TEST_CREDITS_CONFIG,
				addonMonth(clock.now())
			)
		).toBe("billing_off");
		expect(polar?.readBalanceCalls).toBe(0);
		expect(polar?.ingestCalls).toEqual([]);
	});
});
