import { describe, expect, test } from "bun:test";

import {
	aiProviderCostMicroUsd,
	creditsMonth,
	creditsToMillicredits,
	microUsdToMillicredits,
	nextUtcMidnight,
	usdToMicroUsd,
	utcDay,
	WalletDtoSchema,
} from "./credits";
import {
	addonCreditCost,
	aiModelPrice,
	CREDITS_CONFIG,
	findCreditPack,
	MIN_CREDIT_PACK_PRICE_CENTS,
} from "./credits-config";
import { API_ROUTES } from "./openapi";

/**
 * Credits wallet contract and config (30 Nov 2026): the money maths never
 * undercharges, the config never gives credits away, and the wallet routes
 * are in the route table agents are generated from.
 */

describe("credits maths", () => {
	test("a provider cost is converted at the margin and rounded up, never down", () => {
		const price = {
			inputUsdPerMillionTokens: 0.3,
			outputUsdPerMillionTokens: 2.5,
		};
		// 1000 * 0.3 + 500 * 2.5 = 1550 micro dollars.
		expect(
			aiProviderCostMicroUsd(price, { inputTokens: 1000, outputTokens: 500 })
		).toBe(1550);
		// 1550 micro dollars * 1.5 = 0.2325 credits = 232.5 millicredits, rounded up.
		expect(microUsdToMillicredits(1550, 1.5)).toBe(233);
		expect(
			aiProviderCostMicroUsd(price, { inputTokens: 1, outputTokens: 0 })
		).toBe(1);
		expect(microUsdToMillicredits(1, 1)).toBe(1);
		expect(microUsdToMillicredits(0, 1.5)).toBe(0);
	});

	test("negative token counts cost nothing rather than giving credits back", () => {
		const price = { inputUsdPerMillionTokens: 1, outputUsdPerMillionTokens: 1 };
		expect(
			aiProviderCostMicroUsd(price, { inputTokens: -500, outputTokens: -1 })
		).toBe(0);
	});

	test("a prompt over the long-prompt threshold pays the long-prompt prices for every token", () => {
		const price = aiModelPrice(CREDITS_CONFIG, "claude-haiku-5-5");
		expect(price?.longPrompt?.overInputTokens).toBe(100_000);
		if (!price) {
			throw new Error("claude-haiku-5-5 has no price");
		}
		// At the threshold: 100,000 * 0.1 + 1000 * 0.5 = 10,500 micro dollars.
		expect(
			aiProviderCostMicroUsd(price, {
				inputTokens: 100_000,
				outputTokens: 1000,
			})
		).toBe(10_500);
		// One token over: 100,001 * 0.5 + 1000 * 2.5, rounded up.
		expect(
			aiProviderCostMicroUsd(price, {
				inputTokens: 100_001,
				outputTokens: 1000,
			})
		).toBe(52_501);
	});

	test("whole amounts survive floating point without an extra unit", () => {
		expect(creditsToMillicredits(4.99)).toBe(4990);
		expect(creditsToMillicredits(0.1 + 0.2)).toBe(300);
		expect(usdToMicroUsd(0.1)).toBe(100_000);
		expect(usdToMicroUsd(20)).toBe(20_000_000);
	});

	test("the daily cap day and month are UTC", () => {
		const late = new Date("2026-12-31T23:59:59.999Z");
		expect(utcDay(late)).toBe("2026-12-31");
		expect(creditsMonth(late)).toBe("2026-12");
		expect(nextUtcMidnight(late).toISOString()).toBe(
			"2027-01-01T00:00:00.000Z"
		);
		expect(
			nextUtcMidnight(new Date("2026-12-01T00:00:00.000Z")).toISOString()
		).toBe("2026-12-02T00:00:00.000Z");
	});

	test("an older client still parses a wallet in a state it does not know", () => {
		expect(
			WalletDtoSchema.parse({
				aiHoldCredits: 15,
				balanceCredits: 10,
				billingEnabled: true,
				heldCredits: 0,
				owedCredits: 0,
				pendingCredits: 0,
				refreshedAt: null,
				spendableCredits: 10,
				state: "a-future-state",
			}).state
		).toBe("a-future-state");
	});
});

describe("credits config", () => {
	test("no pack gives credits away or costs less than the smallest allowed pack", () => {
		expect(CREDITS_CONFIG.packs.length).toBeGreaterThan(0);
		for (const pack of CREDITS_CONFIG.packs) {
			expect(pack.priceCents).toBeGreaterThanOrEqual(
				MIN_CREDIT_PACK_PRICE_CENTS
			);
			expect(pack.credits).toBeGreaterThan(0);
			expect(pack.credits).toBeLessThanOrEqual(pack.priceCents);
		}
		const ids = CREDITS_CONFIG.packs.map((pack) => pack.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	test("the AI is never sold below its cost and one answer's hold fits the daily cap", () => {
		expect(CREDITS_CONFIG.aiMargin).toBeGreaterThanOrEqual(1);
		expect(CREDITS_CONFIG.aiMaxCallCostUsd).toBeGreaterThan(0);
		expect(CREDITS_CONFIG.aiDailyCapUsd).toBeGreaterThanOrEqual(
			CREDITS_CONFIG.aiMaxCallCostUsd
		);
	});

	test("the auto top-up defaults name a real pack and sit inside the limits", () => {
		const { autoTopUpDefaults: defaults, autoTopUpLimits: limits } =
			CREDITS_CONFIG;
		expect(findCreditPack(CREDITS_CONFIG, defaults.packId)?.priceCents).toBe(
			MIN_CREDIT_PACK_PRICE_CENTS
		);
		expect(defaults.thresholdCredits).toBeGreaterThanOrEqual(
			limits.minThresholdCredits
		);
		expect(defaults.thresholdCredits).toBeLessThanOrEqual(
			limits.maxThresholdCredits
		);
		expect(defaults.monthlyCapCents).toBeGreaterThanOrEqual(
			limits.minMonthlyCapCents
		);
		expect(defaults.monthlyCapCents).toBeLessThanOrEqual(
			limits.maxMonthlyCapCents
		);
	});

	test("lookups only answer for their own keys, not inherited object members", () => {
		expect(aiModelPrice(CREDITS_CONFIG, "toString")).toBeNull();
		expect(addonCreditCost(CREDITS_CONFIG, "constructor")).toBeNull();
		expect(findCreditPack(CREDITS_CONFIG, "pack-0")).toBeUndefined();
	});
});

describe("wallet routes", () => {
	test("are in the route table for signed-in users and agents", () => {
		const wallet = API_ROUTES.filter((route) =>
			route.path.startsWith("/api/wallet")
		);
		expect(wallet.map((route) => `${route.method} ${route.path}`)).toEqual([
			"GET /api/wallet",
			"GET /api/wallet/charges",
			"GET /api/wallet/packs",
			"POST /api/wallet/checkout",
			"GET /api/wallet/auto-top-up",
			"PUT /api/wallet/auto-top-up",
		]);
		// Only a signed-in person may agree to auto top-up.
		expect(
			wallet.filter((route) => route.auth !== "user").map((r) => r.method)
		).toEqual(["PUT"]);
		for (const route of wallet) {
			expect(route.release).toBe("credits");
		}
	});
});
