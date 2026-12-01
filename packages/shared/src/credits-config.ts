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
 * Every value marked `PLACEHOLDER: owner decides` is a placeholder until
 * the owner sets it. Model token prices are copied from the provider's own
 * price page named next to them.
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
		// PLACEHOLDER: owner decides (which add-ons take credits, and how many a month)
		[STATIC_IP_ADDON.id]: {
			credits: STATIC_IP_ADDON.priceMonthlyCents,
			period: "month",
		},
	},
	// PLACEHOLDER: owner decides (provider cost of all AI answers per UTC day, US dollars)
	aiDailyCapUsd: 20,
	// PLACEHOLDER: owner decides (margin on top of the real model cost)
	aiMargin: 1.5,
	// PLACEHOLDER: owner decides (highest provider cost of one AI answer, US dollars)
	aiMaxCallCostUsd: 0.1,
	// PLACEHOLDER: owner decides (output tokens per step of an answer)
	aiMaxOutputTokens: 8192,
	aiModelPrices: {
		// Copy each price from the provider's own price page. Gemini models:
		// https://ai.google.dev/gemini-api/docs/pricing (paid tier, text input).
		"gemini-2.5-flash": {
			// PLACEHOLDER: owner decides (copy from the provider price page)
			inputUsdPerMillionTokens: 0.3,
			// PLACEHOLDER: owner decides (copy from the provider price page)
			outputUsdPerMillionTokens: 2.5,
		},
	},
	autoTopUpDefaults: {
		// PLACEHOLDER: owner decides (default monthly cap of auto top-up, US cents)
		monthlyCapCents: 5000,
		// Money review 30 Nov: the default pack is the $10 one (smaller packs lose to fees).
		packId: "pack-1000",
		// PLACEHOLDER: owner decides (default balance below which auto top-up buys)
		thresholdCredits: 200,
	},
	autoTopUpLimits: {
		// PLACEHOLDER: owner decides (highest monthly cap a person may set, US cents)
		maxMonthlyCapCents: 50_000,
		// PLACEHOLDER: owner decides (highest threshold a person may set)
		maxThresholdCredits: 5000,
		// PLACEHOLDER: owner decides (lowest monthly cap a person may set, US cents)
		minMonthlyCapCents: 1000,
		// PLACEHOLDER: owner decides (lowest threshold a person may set)
		minThresholdCredits: 50,
	},
	packs: [
		// Money review 30 Nov: the smallest pack is $10.
		// PLACEHOLDER: owner decides (pack size and price)
		{ credits: 1000, id: "pack-1000", priceCents: 1000 },
		// PLACEHOLDER: owner decides (pack size and price)
		{ credits: 2500, id: "pack-2500", priceCents: 2500 },
		// PLACEHOLDER: owner decides (pack size and price)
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
