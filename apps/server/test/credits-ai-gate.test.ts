import { describe, expect, test } from "bun:test";

import {
	createTestCredits,
	polarError,
	TEST_CREDITS_CONFIG,
	TEST_MODEL,
} from "./helpers/credits-fakes";

/**
 * AI gate (30 Nov 2026): every AI answer needs a priced model, room under
 * the site's daily dollar cap (also with billing off) and, with billing
 * on, a hold on the paying wallet. With the test config one answer holds
 * $0.05 of provider cost (10 credits at margin 2), the site may spend $1 a
 * day (20 holds), and 1000 input + 500 output tokens cost $0.003 (0.6
 * credits).
 */

const ACCOUNT = "user-1";
const OTHER = "user-2";
const MINUTE = 60_000;
const DAY = "2026-12-01";
const HOLD_MICRO_USD = 50_000;

function start(accountId = ACCOUNT, model = TEST_MODEL) {
	return { accountId, label: "AI assistant", model, serverId: "srv-1" };
}

function step(
	inputTokens: number | undefined,
	outputTokens: number | undefined
) {
	return { usage: { inputTokens, outputTokens } };
}

describe("AI gate: refusals before any model call", () => {
	test("a model without a price is refused and holds nothing", async () => {
		const { credits, dailySpend, polar } = createTestCredits();
		await expect(
			credits.ai.begin(start(ACCOUNT, "unpriced-model"))
		).rejects.toMatchObject({ code: "ai_price_missing", status: 503 });
		expect(dailySpend.days.size).toBe(0);
		expect(polar?.readBalanceCalls).toBe(0);
	});

	test("an empty wallet answers credits_empty and gives the daily hold back", async () => {
		const { credits, dailySpend } = createTestCredits();
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "credits_empty",
			details: { neededCredits: 10, owedCredits: 0, spendableCredits: 0 },
			status: 402,
		});
		expect(dailySpend.days.get(DAY)).toMatchObject({
			holds: [],
			spentMicroUsd: 0,
		});
	});

	test("a wallet below one answer's hold answers credits_empty", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 9);
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "credits_empty",
			details: { neededCredits: 10, spendableCredits: 9 },
		});
	});

	test("a negative Polar balance answers credits_empty with the amount owed", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 50);
		polar?.consumed.set(ACCOUNT, 62.5);
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "credits_empty",
			details: { owedCredits: 12.5, spendableCredits: 0 },
			status: 402,
		});
	});

	test("billing on with no Polar port answers credits_unavailable (fail closed)", async () => {
		const { credits, dailySpend } = createTestCredits({ polar: null });
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "credits_unavailable",
			status: 503,
		});
		expect(dailySpend.days.get(DAY)?.holds).toEqual([]);
	});

	test("a cached balance Polar could not refresh for 10 minutes answers credits_unavailable", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const meter = await credits.ai.begin(start());
		await meter.finish();
		if (polar) {
			polar.failWith = polarError(502);
		}
		clock.advance(10 * MINUTE);
		await (await credits.ai.begin(start())).finish();
		clock.advance(1);
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "credits_unavailable",
		});
	});
});

describe("AI gate: daily dollar cap of the whole site", () => {
	test("applies with billing off, refuses until midnight UTC, alerts once and never calls Polar", async () => {
		const { alerts, clock, credits, polar } = createTestCredits({
			billingEnabled: false,
		});
		clock.set(`${DAY}T23:00:00.000Z`);
		for (let i = 0; i < 20; i += 1) {
			await credits.ai.begin(start());
		}
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "ai_daily_cap",
			details: { resetsAt: "2026-12-02T00:00:00.000Z" },
			status: 503,
		});
		await expect(credits.ai.begin(start(OTHER))).rejects.toMatchObject({
			code: "ai_daily_cap",
		});
		expect(alerts).toHaveLength(1);
		expect(alerts[0]).toMatchObject({
			key: `ai_daily_cap:${DAY}`,
			title: "AI daily cap reached",
		});
		clock.set("2026-12-02T00:00:00.000Z");
		await credits.ai.begin(start());
		expect(polar?.readBalanceCalls).toBe(0);
		expect(polar?.ingestCalls).toEqual([]);
	});

	test("concurrent answers cannot pass the cap together", async () => {
		const { alerts, credits, dailySpend } = createTestCredits({
			billingEnabled: false,
		});
		const results = await Promise.allSettled(
			Array.from({ length: 25 }, () => credits.ai.begin(start()))
		);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(20);
		expect(
			results.filter(
				(r) =>
					r.status === "rejected" &&
					(r.reason as { code?: string }).code === "ai_daily_cap"
			)
		).toHaveLength(5);
		expect(dailySpend.days.get(DAY)?.holds).toHaveLength(20);
		expect(alerts).toHaveLength(1);
	});

	test("an ended answer counts its real cost, so the hold's room comes back", async () => {
		const { credits, dailySpend } = createTestCredits({
			billingEnabled: false,
		});
		const meters = await Promise.all(
			Array.from({ length: 20 }, () => credits.ai.begin(start()))
		);
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "ai_daily_cap",
		});
		// Two answers that cost $0.003 each give back $0.094 of their holds.
		for (const meter of meters.slice(0, 2)) {
			meter.onStepEnd(step(1000, 500));
			await meter.finish();
		}
		expect(dailySpend.days.get(DAY)?.spentMicroUsd).toBe(6000);
		await credits.ai.begin(start());
	});

	test("refuses a user who has credits, without touching their wallet", async () => {
		const { credits, polar, store } = createTestCredits();
		polar?.grant(ACCOUNT, 1000);
		polar?.grant(OTHER, 1000);
		for (let i = 0; i < 20; i += 1) {
			await credits.ai.begin(start(ACCOUNT));
		}
		await expect(credits.ai.begin(start(OTHER))).rejects.toMatchObject({
			code: "ai_daily_cap",
		});
		expect(store.records.get(OTHER)).toBeUndefined();
	});

	test("a hold of an answer whose process died stops counting after its TTL", async () => {
		const { clock, credits } = createTestCredits({ billingEnabled: false });
		for (let i = 0; i < 20; i += 1) {
			await credits.ai.begin(start());
		}
		clock.advance(15 * MINUTE - 1);
		await expect(credits.ai.begin(start())).rejects.toMatchObject({
			code: "ai_daily_cap",
		});
		clock.advance(MINUTE);
		await credits.ai.begin(start());
	});

	test("an answer that runs past midnight settles on the day it started", async () => {
		const { clock, credits, dailySpend } = createTestCredits({
			billingEnabled: false,
		});
		clock.set(`${DAY}T23:59:59.000Z`);
		const meter = await credits.ai.begin(start());
		clock.advance(2000);
		meter.onStepEnd(step(1000, 500));
		await meter.finish();
		expect(dailySpend.days.get(DAY)).toMatchObject({
			holds: [],
			spentMicroUsd: 3000,
		});
		expect(dailySpend.days.get("2026-12-02")).toBeUndefined();
	});
});

describe("AI gate: metering an answer", () => {
	test("an answer is charged its real token cost times the margin, once", async () => {
		const { clock, credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const meter = await credits.ai.begin(start());
		expect((await credits.wallet.view(ACCOUNT)).heldCredits).toBe(10);
		meter.onStepStart();
		meter.onStepEnd(step(1000, 500));
		await Promise.all([
			meter.onEnd(),
			meter.onError({ error: new Error("late") }),
			meter.onAbort(),
		]);
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			pendingCredits: 0.6,
			spendableCredits: 99.4,
		});
		const { charges } = await credits.wallet.recentCharges(ACCOUNT, 20);
		expect(charges).toHaveLength(1);
		expect(charges[0]).toMatchObject({
			at: clock.now().toISOString(),
			credits: 0.6,
			kind: "ai",
			label: "AI assistant",
			pending: true,
			serverId: "srv-1",
		});
		expect(charges[0]?.id.startsWith("ai:")).toBe(true);
	});

	test("concurrent answers on one wallet can never overspend it", async () => {
		const { credits, dailySpend, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 35);
		await credits.wallet.refresh(ACCOUNT);
		const results = await Promise.allSettled(
			Array.from({ length: 10 }, () => credits.ai.begin(start()))
		);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
		expect(
			results.filter(
				(r) =>
					r.status === "rejected" &&
					(r.reason as { code?: string }).code === "credits_empty"
			)
		).toHaveLength(7);
		// Refused answers gave their daily cap holds back.
		expect(dailySpend.days.get(DAY)?.holds).toHaveLength(3);
		expect((await credits.wallet.view(ACCOUNT)).spendableCredits).toBe(5);
	});

	test("a step whose tokens the provider did not report is charged the whole hold", async () => {
		const { credits, dailySpend, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const meter = await credits.ai.begin(start());
		meter.onStepEnd(step(undefined, 500));
		await meter.finish();
		expect((await credits.wallet.view(ACCOUNT)).pendingCredits).toBe(10);
		expect(dailySpend.days.get(DAY)?.spentMicroUsd).toBe(HOLD_MICRO_USD);
	});

	test("a tiny answer is rounded up to a millicredit, never free", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const meter = await credits.ai.begin(start());
		meter.onStepEnd(step(1, 0));
		await meter.finish();
		expect((await credits.wallet.view(ACCOUNT)).pendingCredits).toBe(0.001);
	});

	test("an answer that failed before any step charges nothing and releases its holds", async () => {
		const { credits, dailySpend, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const meter = await credits.ai.begin(start());
		meter.onStepStart();
		await meter.onError({ error: new Error("provider 500") });
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			pendingCredits: 0,
			spendableCredits: 100,
		});
		expect(dailySpend.days.get(DAY)).toMatchObject({
			holds: [],
			spentMicroUsd: 0,
		});
	});

	test("an abort mid-step charges the rest of the hold; after a finished step only its cost", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const cutOff = await credits.ai.begin(start());
		cutOff.onStepStart();
		cutOff.onStepEnd(step(1000, 500));
		cutOff.onStepStart();
		await cutOff.onAbort();
		expect((await credits.wallet.view(ACCOUNT)).pendingCredits).toBe(10);
		const between = await credits.ai.begin(start());
		between.onStepStart();
		between.onStepEnd(step(1000, 500));
		await between.onAbort();
		expect((await credits.wallet.view(ACCOUNT)).pendingCredits).toBe(10.6);
	});

	test("a failed daily spend write still records the wallet charge", async () => {
		const { credits, dailySpend, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const meter = await credits.ai.begin(start());
		meter.onStepEnd(step(1000, 500));
		dailySpend.settle = () => Promise.reject(new Error("mongo down"));
		await meter.finish();
		expect(await credits.wallet.view(ACCOUNT)).toMatchObject({
			heldCredits: 0,
			pendingCredits: 0.6,
		});
	});

	test("the tool loop stops before a further step could pass the hold", async () => {
		const { credits, polar } = createTestCredits();
		polar?.grant(ACCOUNT, 100);
		const meter = await credits.ai.begin(start());
		// 20,000 input tokens cost $0.02; the hold is $0.05.
		const big = step(20_000, 0);
		expect(meter.budgetReached({ steps: [big] })).toBe(false);
		expect(meter.budgetReached({ steps: [big, big] })).toBe(true);
		expect(meter.budgetReached({ steps: [step(1000, 500)] })).toBe(false);
		expect(meter.maxOutputTokens).toBe(TEST_CREDITS_CONFIG.aiMaxOutputTokens);
	});
});
