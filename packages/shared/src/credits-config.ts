import { STATIC_IP_ADDON } from "./addons";

/**
 * Credits wallet: every number the owner decides, in one place.
 *
 * One credit is one US cent, so a number of credits and a number of US
 * cents are the same number. Polar holds every balance (a `credits` meter:
 * packs credit it, usage events consume it); the API only blocks spending
 * at zero. Nothing here gives credits away: there is no starter grant, no
 * trial and no promotional balance, and none may be added to this file.
 *
 * Every value carries the reason it was set (the CEO review of 11 Dec
 * 2026 replaced the old placeholders). Model token prices are copied from
 * the provider's own price page named next to them.
 */

/** A pack of credits sold as a one-time Polar product. */
export interface CreditPack {
	/** Credits granted once when the pack is paid. Never more than `priceCents`. */
	credits: number;
	/** Stable id, used in `POLAR_PRODUCTS["credits-<id>"]` and in the API. */
	id: string;
	/** Price in US cents. */
	priceCents: number;
}

/** Token prices of one AI model, in US dollars per one million tokens. */
export interface AiModelPrice {
	inputUsdPerMillionTokens: number;
	/**
	 * Higher prices of a request whose prompt (input tokens) is over
	 * `overInputTokens`, for models the provider prices by prompt length.
	 * They then apply to all of that request's tokens.
	 */
	longPrompt?: {
		inputUsdPerMillionTokens: number;
		outputUsdPerMillionTokens: number;
		overInputTokens: number;
	};
	/** Output tokens include the model's thinking tokens (Gemini bills them as output). */
	outputUsdPerMillionTokens: number;
}

/** What an add-on costs when it is paid with credits. */
export interface AddonCreditCost {
	/** Credits taken once per period. */
	credits: number;
	period: "month";
}

export interface CreditsConfig {
	/** Add-ons that can be paid with credits, by add-on id. Others cannot. */
	addonCreditCosts: Readonly<Record<string, AddonCreditCost>>;
	/**
	 * Real provider cost of every AI answer of every user together, per UTC
	 * day, in US dollars. At the cap the AI refuses everyone until midnight
	 * UTC, also with billing off (it protects the provider key).
	 */
	aiDailyCapUsd: number;
	/** Multiplier on the real model cost of an AI answer (1 = at cost). */
	aiMargin: number;
	/**
	 * Highest provider cost one AI answer may reach, in US dollars. It is
	 * held before the answer starts (times the margin, in credits) and the
	 * tool loop stops before a further step could pass it.
	 */
	aiMaxCallCostUsd: number;
	/** Most output tokens the model may write in one step of an answer. */
	aiMaxOutputTokens: number;
	/**
	 * Token prices per model id (`AI_MODEL`). A model missing here cannot
	 * be measured, so the AI refuses to run it (`ai_price_missing`).
	 */
	aiModelPrices: Readonly<Record<string, AiModelPrice>>;
	/** Auto top-up settings a wallet starts with (auto top-up itself starts off). */
	autoTopUpDefaults: {
		monthlyCapCents: number;
		packId: string;
		thresholdCredits: number;
	};
	/** Bounds of what a person may set for auto top-up. */
	autoTopUpLimits: {
		maxMonthlyCapCents: number;
		maxThresholdCredits: number;
		minMonthlyCapCents: number;
		minThresholdCredits: number;
	};
	/** Credit packs, cheapest first. */
	packs: readonly CreditPack[];
}

export const CREDITS_CONFIG: CreditsConfig = {
	addonCreditCosts: {
		// Only Static IP takes credits, at its own price (1 credit is 1 cent)
		[STATIC_IP_ADDON.id]: {
			credits: STATIC_IP_ADDON.priceMonthlyCents,
			period: "month",
		},
	},
	// US$20 a day of provider cost at most: about US$600 a month worst case
	aiDailyCapUsd: 20,
	// 50% on top of the model cost covers fees, failed answers and support
	aiMargin: 1.5,
	// 10 cents: a long tool loop on the Flash model stays under it
	aiMaxCallCostUsd: 0.1,
	// 8192 is the Flash model's usual step size: longer answers are cut
	aiMaxOutputTokens: 8192,
	aiModelPrices: {
		// Copy each price from the provider's own price page. One entry per
		// provider default (issue #9, apps/server/src/config-ai.ts); add one
		// for any other AI_MODEL an operator picks.
		// Anthropic models: https://platform.claude.com/docs/en/about-claude/pricing
		// (base input and output tokens; read 18 Dec 2026).
		"claude-haiku-5-5": {
			// Claude Haiku 5.5, prompts up to 100,000 tokens: $0.10 / MTok input
			inputUsdPerMillionTokens: 0.1,
			// Claude Haiku 5.5, prompts over 100,000 tokens: $0.50 in, $2.50 out
			longPrompt: {
				inputUsdPerMillionTokens: 0.5,
				outputUsdPerMillionTokens: 2.5,
				overInputTokens: 100_000,
			},
			// Claude Haiku 5.5, prompts up to 100,000 tokens: $0.50 / MTok output
			outputUsdPerMillionTokens: 0.5,
		},
		// Gemini models: https://ai.google.dev/gemini-api/docs/pricing (paid tier, text input).
		"gemini-2.5-flash": {
			// Gemini 2.5 Flash paid tier, text input, per the page above
			inputUsdPerMillionTokens: 0.3,
			// Gemini 2.5 Flash paid tier, output with thinking tokens, per the page above
			outputUsdPerMillionTokens: 2.5,
		},
		// OpenRouter models: https://openrouter.ai/google/gemini-3.5-flash-lite and
		// https://openrouter.ai/api/v1/models (pricing.prompt and pricing.completion,
		// dollars per token; read 18 Dec 2026). OpenRouter's fee is on buying its
		// credits, not per token, so aiMargin covers it.
		"google/gemini-3.5-flash-lite": {
			// pricing.prompt 0.0000003 per token = $0.30 / MTok
			inputUsdPerMillionTokens: 0.3,
			// pricing.completion (and internal_reasoning) 0.0000025 per token = $2.50 / MTok
			outputUsdPerMillionTokens: 2.5,
		},
	},
	autoTopUpDefaults: {
		// US$50 a month: five of the smallest packs, a safe default cap
		monthlyCapCents: 5000,
		// Money review 30 Nov: the default pack is the $10 one (smaller packs lose to fees).
		packId: "pack-1000",
		// 200 credits (US$2): about the cost of one long AI answer session
		thresholdCredits: 200,
	},
	autoTopUpLimits: {
		// US$500 a month: the most one person may let it spend
		maxMonthlyCapCents: 50_000,
		// 5000 credits (US$50): half a pack of the largest size
		maxThresholdCredits: 5000,
		// US$10: one smallest pack, the money review minimum
		minMonthlyCapCents: 1000,
		// 50 credits (US$0.50): below it a top-up arrives after the balance runs out
		minThresholdCredits: 50,
	},
	packs: [
		// Money review 30 Nov: the smallest pack is $10.
		// US$10 for 1000 credits: 1 credit is 1 cent, no bonus credits
		{ credits: 1000, id: "pack-1000", priceCents: 1000 },
		// US$25 for 2500 credits: same rate, fewer payments
		{ credits: 2500, id: "pack-2500", priceCents: 2500 },
		// US$50 for 5000 credits: same rate, fewest payments
		{ credits: 5000, id: "pack-5000", priceCents: 5000 },
	],
};

/** Smallest pack price the money review allows (Polar fees eat smaller ones). */
export const MIN_CREDIT_PACK_PRICE_CENTS = 1000;

/** `POLAR_PRODUCTS` key of a credit pack's Polar product. */
export function creditPackPolarSlug(packId: string): string {
	return `credits-${packId}`;
}

/** The pack with this id, if the config has one. */
export function findCreditPack(
	config: Pick<CreditsConfig, "packs">,
	packId: string
): CreditPack | undefined {
	return config.packs.find((pack) => pack.id === packId);
}

/** The price entry of a model, or null when the config has none. */
export function aiModelPrice(
	config: Pick<CreditsConfig, "aiModelPrices">,
	model: string
): AiModelPrice | null {
	return Object.hasOwn(config.aiModelPrices, model)
		? (config.aiModelPrices[model] ?? null)
		: null;
}

/** Credits one add-on period costs, or null when it cannot be paid with credits. */
export function addonCreditCost(
	config: Pick<CreditsConfig, "addonCreditCosts">,
	addonId: string
): AddonCreditCost | null {
	return Object.hasOwn(config.addonCreditCosts, addonId)
		? (config.addonCreditCosts[addonId] ?? null)
		: null;
}
