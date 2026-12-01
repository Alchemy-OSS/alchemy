import {
	aiProviderCostMicroUsd,
	microUsdToMillicredits,
	usdToMicroUsd,
} from "@alchemy/shared/credits";
import {
	type AiModelPrice,
	aiModelPrice,
	type CreditsConfig,
} from "@alchemy/shared/credits-config";

/** What one AI answer of a model may cost, and how its real cost is measured. */
export interface AiPricing {
	/** Millicredits held on the wallet while an answer runs. */
	holdMc: number;
	/** Highest provider cost of one answer (micro dollars), held on the daily cap. */
	holdMicroUsd: number;
	margin: number;
	maxOutputTokens: number;
	model: string;
	price: AiModelPrice;
}

/** Tokens of one finished step as the AI SDK reports them (either may be missing). */
export interface StepTokens {
	inputTokens: number | undefined;
	outputTokens: number | undefined;
}

/** Millicredits held per AI answer (what one needs to start). */
export function aiHoldMc(
	config: Pick<CreditsConfig, "aiMargin" | "aiMaxCallCostUsd">
): number {
	return microUsdToMillicredits(
		usdToMicroUsd(config.aiMaxCallCostUsd),
		config.aiMargin
	);
}

/** Pricing of `model`, or null when the config has no price for it. */
export function aiPricing(
	config: CreditsConfig,
	model: string
): AiPricing | null {
	const price = aiModelPrice(config, model);
	if (!price) {
		return null;
	}
	return {
		holdMc: aiHoldMc(config),
		holdMicroUsd: usdToMicroUsd(config.aiMaxCallCostUsd),
		margin: config.aiMargin,
		maxOutputTokens: config.aiMaxOutputTokens,
		model,
		price,
	};
}

/**
 * Real provider cost of one finished step. A step whose token counts the
 * provider did not report costs the whole hold: an unknown cost is never
 * free.
 */
export function stepCostMicroUsd(
	pricing: AiPricing,
	tokens: StepTokens
): number {
	if (tokens.inputTokens === undefined || tokens.outputTokens === undefined) {
		return pricing.holdMicroUsd;
	}
	return aiProviderCostMicroUsd(pricing.price, {
		inputTokens: tokens.inputTokens,
		outputTokens: tokens.outputTokens,
	});
}
