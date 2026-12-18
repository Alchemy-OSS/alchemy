import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { wrapLanguageModel } from "ai";

import {
	AI_KEY_ENV,
	type AiConfig,
	aiApiKey,
	OPENROUTER_BASE_URL,
} from "../config-ai";

/** A language model of the chosen provider, as `wrapLanguageModel` takes it. */
export type AiLanguageModel = Parameters<typeof wrapLanguageModel>[0]["model"];

/** Builds the chosen provider's model for a model id. */
export type AiModelFactory = (modelId: string) => AiLanguageModel;

/**
 * Issue #9: the one place the assistant's provider is created
 * (`AI_PROVIDER`). Null when the chosen provider has no API key, so the
 * AI routes answer 503 `ai_unavailable` (see {@link aiUnavailableMessage}).
 */
export function createAiModelFactory(
	config: Pick<
		AiConfig,
		"aiProvider" | "anthropicApiKey" | "googleApiKey" | "openrouterApiKey"
	>
): AiModelFactory | null {
	const apiKey = aiApiKey(config);
	if (apiKey === null) {
		return null;
	}
	switch (config.aiProvider) {
		case "anthropic": {
			const anthropic = createAnthropic({ apiKey });
			return (modelId) => anthropic(modelId);
		}
		case "openrouter": {
			const openrouter = createOpenAICompatible({
				apiKey,
				baseURL: OPENROUTER_BASE_URL,
				// Streams report token usage only when asked: metering needs it.
				includeUsage: true,
				name: "openrouter",
			});
			return (modelId) => openrouter(modelId);
		}
		default: {
			const google = createGoogleGenerativeAI({ apiKey });
			return (modelId) => google(modelId);
		}
	}
}

/** Why the assistant is off: the chosen provider's key is missing. */
export function aiUnavailableMessage(
	config: Pick<AiConfig, "aiProvider">,
	assistantName: string
): string {
	return `Ask ${assistantName} is not configured (set ${AI_KEY_ENV[config.aiProvider]} on the API server for AI_PROVIDER=${config.aiProvider})`;
}
