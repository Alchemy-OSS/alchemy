import { describe, expect, test } from "bun:test";

import { MAX_REJECTED_ATTEMPTS } from "../src/billing/polar-report";
import { CREDITS_OUTBOX_BATCH } from "../src/credits/usage-outbox";
import { createTestCredits, polarError } from "./helpers/credits-fakes";

/**
 * Usage outbox of the credits wallet (30 Nov 2026): every settled charge
 * goes to Polar's `credits` meter as one event whose id is the charge id,
 * so a resend is never counted twice; Polar being down never loses a
 * charge; a charge Polar keeps rejecting on its own is written off with an
 * operator alert. In-memory stores, fake Polar, hand clock.
 */

const ACCOUNT = "user-1";
const OTHER = "user-2";
const MINUTE = 60_000;
const BACKOFF_MS = 5 * MINUTE;

/** A funded wallet with one settled charge of `credits` per id. */
async function walletWithCharges(ids: readonly string[], credits = 2) {
	const testCredits = createTestCredits();
	const { clock, polar } = testCredits;
	polar?.grant(ACCOUNT, 1000);
	for (const id of ids) {
		await testCredits.credits.wallet.debit(ACCOUNT, {
			amount: credits * 1000,
			at: clock.now(),
			id,
			kind: "addon",
			label: "Static IP (2026-12)",
			serverId: "srv-1",
		});
	}
	const { outbox } = testCredits.credits;
	if (!outbox) {
		throw new Error("the outbox runs with billing on and a Polar port");
	}
	return { ...testCredits, outbox };
}

function sentIds(calls: readonly { externalId: string }[][]): string[][] {
	return calls.map((events) => events.map((event) => event.externalId));
}

describe("credits usage outbox", () => {
	test("sends each charge once as a usage event on the credits meter", async () => {
		const { clock, outbox, polar } = await walletWithCharges(["addon:a"], 4.5);
		expect(await outbox.tick(clock.now())).toBe(1);
		expect(polar?.ingestCalls).toEqual([
			[
				{
					externalCustomerId: ACCOUNT,
					externalId: "addon:a",
					metadata: { credits: 4.5, kind: "addon", serverId: "srv-1" },
					name: "credits.usage",
					timestamp: clock.now(),
				},
			],
		]);
		expect(await outbox.tick(clock.now())).toBe(0);
		expect(polar?.ingestCalls).toHaveLength(1);
		expect(polar?.balanceOf(ACCOUNT)).toBe(995.5);
	});

	test("while Polar is down nothing is lost, and the resend carries the same event id", async () => {
		const { clock, credits, outbox, polar, store } = await walletWithCharges([
			"addon:a",
		]);
		if (polar) {
			polar.failWith = polarError(503);
		}
		expect(await outbox.tick(clock.now())).toBe(0);
		const failed = store.records.get(ACCOUNT)?.outbox[0];
		expect(failed).toMatchObject({ attempts: 1, sentAt: null });
		expect(failed?.nextAttemptAt).toEqual(
			new Date(clock.now().getTime() + BACKOFF_MS)
		);
		// Still counted against the wallet while it waits.
		expect((await credits.wallet.view(ACCOUNT)).pendingCredits).toBe(2);
		if (polar) {
			polar.failWith = null;
		}
		clock.advance(BACKOFF_MS - 1);
		expect(await outbox.tick(clock.now())).toBe(0);
		clock.advance(1);
		expect(await outbox.tick(clock.now())).toBe(1);
		expect(sentIds(polar?.ingestCalls ?? [])).toEqual([
			["addon:a"],
			["addon:a"],
		]);
		expect(polar?.balanceOf(ACCOUNT)).toBe(998);
	});

	test("an event Polar applied before a lost answer is not counted again on resend", async () => {
		const { clock, outbox, polar } = await walletWithCharges(["addon:a"]);
		// Polar counted the event but the answer never arrived.
		await polar?.ingestCharges([
			{
				externalCustomerId: ACCOUNT,
				externalId: "addon:a",
				metadata: { credits: 2 },
				name: "credits.usage",
				timestamp: clock.now(),
			},
		]);
		expect(await outbox.tick(clock.now())).toBe(1);
		expect(polar?.balanceOf(ACCOUNT)).toBe(998);
	});

	test("wrong token, rate limits and server errors back off and are never written off", async () => {
		const { alerts, clock, outbox, polar, store } = await walletWithCharges([
			"addon:a",
		]);
		for (const status of [401, 403, 429, 500]) {
			if (polar) {
				polar.failWith = polarError(status);
			}
			for (let i = 0; i < MAX_REJECTED_ATTEMPTS; i += 1) {
				await outbox.tick(clock.now());
				clock.advance(7 * 60 * MINUTE);
			}
		}
		expect(store.records.get(ACCOUNT)?.outbox).toHaveLength(1);
		expect(alerts).toEqual([]);
	});

	test("a charge Polar rejects on its own is isolated, then written off once with an alert", async () => {
		const { alerts, clock, credits, outbox, polar, store } =
			await walletWithCharges(["addon:a", "addon:bad", "addon:c"]);
		if (polar) {
			polar.rejectEventId = "addon:bad";
		}
		expect(await outbox.tick(clock.now())).toBe(2);
		expect(sentIds(polar?.ingestCalls ?? [])).toEqual([
			["addon:a", "addon:bad", "addon:c"],
			["addon:a"],
			["addon:bad"],
			["addon:c"],
		]);
		for (let i = 1; i < MAX_REJECTED_ATTEMPTS; i += 1) {
			clock.advance(7 * 60 * MINUTE);
			await outbox.tick(clock.now());
			expect(alerts).toHaveLength(i === MAX_REJECTED_ATTEMPTS - 1 ? 1 : 0);
		}
		expect(
			store.records.get(ACCOUNT)?.outbox.map((charge) => charge.id)
		).toEqual(["addon:a", "addon:c"]);
		expect(alerts[0]).toMatchObject({
			key: "credit_charge_dead_letter:addon:bad",
			title: "Credit charge written off",
		});
		// The written-off charge no longer holds credits back.
		clock.advance(3 * MINUTE);
		expect((await credits.wallet.view(ACCOUNT)).spendableCredits).toBe(996);
	});

	test("sends nothing while another API instance holds the lease", async () => {
		const { clock, lease, outbox, polar } = await walletWithCharges([
			"addon:a",
		]);
		lease.held = false;
		expect(await outbox.tick(clock.now())).toBe(0);
		expect(outbox.lastTickAt).toEqual(clock.now());
		expect(polar?.ingestCalls).toEqual([]);
	});

	test("drains a backlog larger than one batch in one tick, oldest first", async () => {
		const ids = Array.from(
			{ length: CREDITS_OUTBOX_BATCH + 3 },
			(_, index) => `addon:${String(index).padStart(4, "0")}`
		);
		const { clock, outbox, polar } = await walletWithCharges(ids, 1);
		expect(await outbox.tick(clock.now())).toBe(ids.length);
		expect(polar?.ingestCalls.map((events) => events.length)).toEqual([
			CREDITS_OUTBOX_BATCH,
			3,
		]);
		expect(polar?.ingestCalls[0]?.[0]?.externalId).toBe("addon:0000");
	});

	test("charges of several wallets go to their own Polar customers", async () => {
		const { clock, credits, outbox, polar } = await walletWithCharges([
			"addon:a",
		]);
		polar?.grant(OTHER, 50);
		await credits.wallet.debit(OTHER, {
			amount: 3000,
			at: clock.now(),
			id: "addon:b",
			kind: "addon",
			label: "Static IP (2026-12)",
			serverId: "srv-2",
		});
		expect(await outbox.tick(clock.now())).toBe(2);
		expect(polar?.balanceOf(ACCOUNT)).toBe(998);
		expect(polar?.balanceOf(OTHER)).toBe(47);
	});

	test("there is no outbox with billing off or without a Polar port", () => {
		expect(createTestCredits({ billingEnabled: false }).credits.outbox).toBe(
			null
		);
		expect(createTestCredits({ polar: null }).credits.outbox).toBe(null);
	});
});
