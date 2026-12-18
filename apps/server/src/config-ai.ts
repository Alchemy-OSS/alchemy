import { blank } from "./config-values";
import type { CoercedEnvSchema } from "./env";

/**
 * Issue #9: the AI assistant's model provider (`AI_PROVIDER`). Google
 * Gemini is the default; Anthropic and OpenRouter (through its
 * OpenAI-compatible API) are the alternatives.
 */
export const AI_PROVIDERS = ["google", "anthropic", "openrouter"] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

/** `AI_PROVIDER` when unset. */
export const DEFAULT_AI_PROVIDER: AiProviderName = "google";

/**
 * Model of each provider when `AI_MODEL` is unset. Each one has a token
 * price in `CREDITS_CONFIG.aiModelPrices`, so its answers are metered.
 */
export const DEFAULT_AI_MODELS: Readonly<Record<AiProviderName, string>> = {
	anthropic: "claude-haiku-5-5",
	google: "gemini-2.5-flash",
	openrouter: "google/gemini-3.5-flash-lite",
};

/** The variable holding each provider's API key. */
export const AI_KEY_ENV: Readonly<Record<AiProviderName, string>> = {
	anthropic: "ANTHROPIC_API_KEY",
	google: "GOOGLE_GENERATIVE_AI_API_KEY",
	openrouter: "OPENROUTER_API_KEY",
};

/** OpenRouter's OpenAI-compatible API (https://openrouter.ai/docs). */
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export interface AiConfig {
	/** AI_MODEL, else the provider's {@link DEFAULT_AI_MODELS} entry. */
	aiModel: string;
	/** AI_PROVIDER, default google. */
	aiProvider: AiProviderName;
	anthropicApiKey: string | null;
	googleApiKey: string | null;
	openrouterApiKey: string | null;
}

type AiEnv = Pick<
	CoercedEnvSchema,
	| "AI_MODEL"
	| "AI_PROVIDER"
	| "ANTHROPIC_API_KEY"
	| "GOOGLE_GENERATIVE_AI_API_KEY"
	| "OPENROUTER_API_KEY"
>;

/**
 * The AI settings. An explicit `AI_PROVIDER` without its key fails the
 * boot (the operator chose a provider the API cannot call). Unset, the
 * provider is Google and its key stays optional: without it the AI routes
 * answer 503 `ai_unavailable`, as before.
 */
export function parseAiConfig(env: AiEnv): AiConfig {
	const chosen = blank(env.AI_PROVIDER)?.toLowerCase() ?? null;
	if (chosen !== null && !AI_PROVIDERS.includes(chosen as AiProviderName)) {
		throw new Error(
			`AI_PROVIDER must be one of ${AI_PROVIDERS.join(", ")}, not "${chosen}"`
		);
	}
	const aiProvider = (chosen ?? DEFAULT_AI_PROVIDER) as AiProviderName;
	const config: AiConfig = {
		aiModel: blank(env.AI_MODEL) ?? DEFAULT_AI_MODELS[aiProvider],
		aiProvider,
		anthropicApiKey: blank(env.ANTHROPIC_API_KEY),
		googleApiKey: blank(env.GOOGLE_GENERATIVE_AI_API_KEY),
		openrouterApiKey: blank(env.OPENROUTER_API_KEY),
	};
	if (chosen !== null && aiApiKey(config) === null) {
		throw new Error(
			`AI_PROVIDER=${aiProvider} needs ${AI_KEY_ENV[aiProvider]} (or unset AI_PROVIDER to keep the default, Google)`
		);
	}
	return config;
}

/** The API key of the chosen provider, or null when it is not set. */
export function aiApiKey(
	config: Pick<
		AiConfig,
		"aiProvider" | "anthropicApiKey" | "googleApiKey" | "openrouterApiKey"
	>
): string | null {
	switch (config.aiProvider) {
		case "anthropic":
			return config.anthropicApiKey;
		case "openrouter":
			return config.openrouterApiKey;
		default:
			return config.googleApiKey;
	}
}
