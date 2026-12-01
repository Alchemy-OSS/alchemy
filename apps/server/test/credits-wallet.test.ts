import { describe, expect, test } from "bun:test";

import { createTestCredits, polarError } from "./helpers/credits-fakes";

/**
 * Credits wallet (30 Nov 2026): Polar holds the balance, the API keeps a
 * cached copy, holds and uncounted charges, and refuses to spend at zero,
 * below zero and on a balance it cannot trust. In-memory stores, fake
 * Polar, hand clock.
 */

const ACCOUNT = "user-1";
const MINUTE = 60_000;
const CREDIT = 1000;

function charge(id: string, credits: number, at: Date) {
	return {
		amount: credits * CREDIT,
		at,
		id,
		kind: "ai" as const,
		label: "AI assistant",
		serverId: null,
	};
}

describe("credits wallet: cache of Polar's balance", () => {
	test("a refresh replaces the cached balance with Polar's number", async () => {
		const { clock, credits, polar, store } = createTestCredits();
		store.seed(ACCOUNT, 999 * CREDIT, clock.now());
		polar?.grant(ACCOUNT, 40);
		clock.advance(MINUTE);
		const view = await credits.wallet.view(ACCOUNT);
		expect(view.balanceCredits).toBe(40);
		expect(view.spendableCredits).toBe(40);
		expect(view.state).toBe("ok");
	});

	test("Polar is read again only once the cache is a minute old", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 40);
		await credits.wallet.view(ACCOUNT);
		clock.advance(MINUTE - 1);
		await credits.wallet.view(ACCOUNT);
		expect(polar?.readBalanceCalls).toBe(1);
		clock.advance(1);
		await credits.wallet.view(ACCOUNT);
		expect(polar?.readBalanceCalls).toBe(2);
	});

	test("a balance Polar sends is ignored when a later read is stored", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 40);
		await credits.wallet.view(ACCOUNT);
		await credits.wallet.recordPolarBalance(
			ACCOUNT,
			7,
			new Date(clock.now().getTime() - 1000)
		);
		expect((await credits.wallet.view(ACCOUNT)).balanceCredits).toBe(40);
		clock.advance(1000);
		await credits.wallet.recordPolarBalance(ACCOUNT, 7, clock.now());
		expect((await credits.wallet.view(ACCOUNT)).balanceCredits).toBe(7);
	});

	test("while Polar is down the cache serves for 10 minutes, then spending fails closed", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		await credits.wallet.reserve(ACCOUNT, CREDIT);
		if (polar) {
			polar.failWith = polarError(503);
		}
		clock.advance(9 * MINUTE);
		await credits.wallet.reserve(ACCOUNT, CREDIT);
		clock.advance(MINUTE + 1);
		await expect(credits.wallet.reserve(ACCOUNT, CREDIT)).rejects.toMatchObject(
			{
				code: "credits_unavailable",
				status: 503,
			}
		);
		const view = await credits.wallet.view(ACCOUNT);
		expect(view.state).toBe("unavailable");
		expect(view.spendableCredits).toBeNull();
	});

	test("nothing is spent on a balance never read", async () => {
		const { credits, polar } = createTestCredits();
		if (polar) {
			polar.failWith = new Error("connect ECONNREFUSED");
		}
		await expect(credits.wallet.reserve(ACCOUNT, CREDIT)).rejects.toMatchObject(
			{
				code: "credits_unavailable",
			}
		);
	});

	test("with billing on and no Polar port every spend is refused (fail closed)", async () => {
		const { clock, credits } = createTestCredits({ polar: null });
		await expect(credits.wallet.reserve(ACCOUNT, CREDIT)).rejects.toMatchObject(
			{
				code: "credits_unavailable",
			}
		);
		await expect(
			credits.wallet.debit(ACCOUNT, charge("c1", 1, clock.now()))
		).rejects.toMatchObject({ code: "credits_unavailable" });
		expect((await credits.wallet.view(ACCOUNT)).state).toBe("unavailable");
	});

	test("with billing off the wallet is off and Polar is never called", async () => {
		const { credits, polar } = createTestCredits({ billingEnabled: false });
		polar?.grant(ACCOUNT, 100);
		const view = await credits.wallet.view(ACCOUNT);
		expect(view).toMatchObject({
			balanceCredits: null,
			billingEnabled: false,
			spendableCredits: null,
			state: "off",
		});
		expect(await credits.wallet.recentCharges(ACCOUNT, 20)).toEqual({
			charges: [],
		});
		expect(polar?.readBalanceCalls).toBe(0);
	});
});

describe("credits wallet: spending rules", () => {
	test("a negative Polar balance blocks every spend and shows what is owed", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		polar?.consumed.set(ACCOUNT, 105);
		await expect(credits.wallet.reserve(ACCOUNT, CREDIT)).rejects.toMatchObject(
			{
				code: "credits_empty",
				details: { owedCredits: 5, spendableCredits: 0 },
				status: 402,
			}
		);
		await expect(
			credits.wallet.debit(ACCOUNT, charge("c1", 1, clock.now()))
		).rejects.toMatchObject({ code: "credits_empty" });
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			owedCredits: 5,
			spendableCredits: 0,
			state: "owed",
		});
		polar?.grant(ACCOUNT, 20);
		clock.advance(MINUTE);
		await credits.wallet.reserve(ACCOUNT, CREDIT);
	});

	test("a zero balance is empty and a hold larger than the balance is refused", async () => {
		const { credits, polar } = createTestCredits();
		await expect(credits.wallet.reserve(ACCOUNT, CREDIT)).rejects.toMatchObject(
			{
				code: "credits_empty",
				details: { neededCredits: 1, owedCredits: 0, spendableCredits: 0 },
			}
		);
		expect((await credits.wallet.view(ACCOUNT)).state).toBe("empty");
		polar?.grant(ACCOUNT, 5);
		await credits.wallet.refresh(ACCOUNT);
		await expect(
			credits.wallet.reserve(ACCOUNT, 6 * CREDIT)
		).rejects.toMatchObject({
			code: "credits_empty",
			details: { neededCredits: 6, spendableCredits: 5 },
		});
	});

	test("reserve holds, settle charges the real cost, release gives the hold back", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 15);
		const first = await credits.wallet.reserve(ACCOUNT, 10 * CREDIT);
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 10,
			spendableCredits: 5,
		});
		await expect(
			credits.wallet.reserve(ACCOUNT, 10 * CREDIT)
		).rejects.toMatchObject({ code: "credits_empty" });
		await credits.wallet.settle(ACCOUNT, first, {
			...charge("ai:1", 0, clock.now()),
			amount: 600,
		});
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			pendingCredits: 0.6,
			spendableCredits: 14.4,
		});
		const second = await credits.wallet.reserve(ACCOUNT, 10 * CREDIT);
		await credits.wallet.settle(ACCOUNT, second, null);
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			spendableCredits: 14.4,
		});
		const { charges } = await credits.wallet.recentCharges(ACCOUNT, 20);
		expect(charges).toEqual([
			{
				at: clock.now().toISOString(),
				credits: 0.6,
				id: "ai:1",
				kind: "ai",
				label: "AI assistant",
				pending: true,
				serverId: null,
			},
		]);
	});

	test("concurrent holds can never take more than the balance", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 35);
		await credits.wallet.refresh(ACCOUNT);
		const results = await Promise.allSettled(
			Array.from({ length: 10 }, () =>
				credits.wallet.reserve(ACCOUNT, 10 * CREDIT)
			)
		);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
		expect(
			results.filter(
				(r) =>
					r.status === "rejected" &&
					(r.reason as { code?: string }).code === "credits_empty"
			)
		).toHaveLength(7);
		expect((await credits.wallet.view(ACCOUNT)).spendableCredits).toBe(5);
	});

	test("a hold of a process that died stops counting after its TTL", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 10);
		await credits.wallet.reserve(ACCOUNT, 10 * CREDIT);
		await expect(credits.wallet.reserve(ACCOUNT, CREDIT)).rejects.toMatchObject(
			{
				code: "credits_empty",
			}
		);
		clock.advance(16 * MINUTE);
		await credits.wallet.reserve(ACCOUNT, 10 * CREDIT);
	});

	test("an acknowledged charge stays counted until a read taken after the count lag", async () => {
		const { clock, credits, polar, store } = createTestCredits();
		polar?.grant(ACCOUNT, 10);
		const hold = await credits.wallet.reserve(ACCOUNT, CREDIT);
		await credits.wallet.settle(ACCOUNT, hold, charge("ai:1", 1, clock.now()));
		// Polar acknowledged the event but has not applied it to the meter yet.
		await store.markSent(ACCOUNT, ["ai:1"], clock.now());
		clock.advance(MINUTE);
		expect((await credits.wallet.view(ACCOUNT)).spendableCredits).toBe(9);
		// Polar applied it; a read started after the lag drops it from the outbox.
		polar?.consumed.set(ACCOUNT, 1);
		clock.advance(2 * MINUTE);
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			pendingCredits: 0,
			spendableCredits: 9,
		});
	});

	test("a refund credits Polar once per idempotency key", async () => {
		const { credits, polar } = createTestCredits();
		await credits.wallet.refund(ACCOUNT, 5, "refund:user-1:order-7");
		await credits.wallet.refund(ACCOUNT, 5, "refund:user-1:order-7");
		expect(polar?.refundCalls.map((call) => call.externalId)).toEqual([
			"refund:user-1:order-7",
			"refund:user-1:order-7",
		]);
		expect(polar?.balanceOf(ACCOUNT)).toBe(5);
		expect((await credits.wallet.view(ACCOUNT)).balanceCredits).toBe(5);
	});
});
