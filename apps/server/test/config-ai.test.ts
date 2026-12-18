import { describe, expect, test } from "bun:test";
import { aiModelPrice, CREDITS_CONFIG } from "@alchemy/shared/credits-config";

import {
	AI_PROVIDERS,
	type AiConfig,
	aiApiKey,
	DEFAULT_AI_MODELS,
	parseAiConfig,
} from "../src/config-ai";
import type { CoercedEnvSchema } from "../src/env";
import {
	aiUnavailableMessage,
	createAiModelFactory,
} from "../src/lib/ai-model";
import { catalogFeatures } from "../src/routes/catalog";
import { testConfig } from "./helpers/app";

/**
 * Issue #9: the assistant's provider is a choice (`AI_PROVIDER`), Google
 * Gemini by default, and every provider's model is built in one factory.
 */

const env = (values: Partial<CoercedEnvSchema>) =>
	values as Parameters<typeof parseAiConfig>[0];

const keys = {
	anthropicApiKey: null,
	googleApiKey: null,
	openrouterApiKey: null,
} satisfies Partial<AiConfig>;

describe("AI_PROVIDER", () => {
	test("unset keeps Google and Gemini, with the key optional", () => {
		expect(parseAiConfig(env({}))).toEqual({
			aiModel: "gemini-2.5-flash",
			aiProvider: "google",
			...keys,
		});
		expect(
			parseAiConfig(env({ GOOGLE_GENERATIVE_AI_API_KEY: "g-key" })).googleApiKey
		).toBe("g-key");
	});

	test("anthropic and openrouter use their own key and default model", () => {
		const anthropic = parseAiConfig(
			env({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "a-key" })
		);
		expect(anthropic.aiProvider).toBe("anthropic");
		expect(anthropic.aiModel).toBe("claude-haiku-5-5");
		expect(aiApiKey(anthropic)).toBe("a-key");

		const openrouter = parseAiConfig(
			env({ AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "o-key" })
		);
		expect(openrouter.aiProvider).toBe("openrouter");
		expect(openrouter.aiModel).toBe("google/gemini-3.5-flash-lite");
		expect(aiApiKey(openrouter)).toBe("o-key");
	});

	test("AI_MODEL overrides the provider's default", () => {
		expect(
			parseAiConfig(
				env({
					AI_MODEL: "claude-haiku-4-5",
					AI_PROVIDER: "anthropic",
					ANTHROPIC_API_KEY: "a-key",
				})
			).aiModel
		).toBe("claude-haiku-4-5");
		expect(parseAiConfig(env({ AI_MODEL: "gemini-2.5-pro" })).aiModel).toBe(
			"gemini-2.5-pro"
		);
	});

	test("a chosen provider without its key fails at boot and names the key", () => {
		expect(() => parseAiConfig(env({ AI_PROVIDER: "anthropic" }))).toThrow(
			"AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY"
		);
		// Another provider's key does not count.
		expect(() =>
			parseAiConfig(
				env({ AI_PROVIDER: "openrouter", ANTHROPIC_API_KEY: "a-key" })
			)
		).toThrow("AI_PROVIDER=openrouter needs OPENROUTER_API_KEY");
		expect(() => parseAiConfig(env({ AI_PROVIDER: "google" }))).toThrow(
			"needs GOOGLE_GENERATIVE_AI_API_KEY"
		);
	});

	test("an unknown provider fails at boot", () => {
		expect(() =>
			parseAiConfig(env({ AI_PROVIDER: "openai" as never }))
		).toThrow("AI_PROVIDER must be one of google, anthropic, openrouter");
	});

	test("every default model has a credit price, so its answers are metered", () => {
		for (const provider of AI_PROVIDERS) {
			expect(
				aiModelPrice(CREDITS_CONFIG, DEFAULT_AI_MODELS[provider])
			).not.toBeNull();
		}
	});
});

describe("the AI model factory", () => {
	test("is null without the chosen provider's key", () => {
		expect(createAiModelFactory({ aiProvider: "google", ...keys })).toBeNull();
		expect(
			createAiModelFactory({
				aiProvider: "anthropic",
				...keys,
				googleApiKey: "g-key",
			})
		).toBeNull();
		expect(aiUnavailableMessage({ aiProvider: "anthropic" }, "Alchemy")).toBe(
			"Ask Alchemy is not configured (set ANTHROPIC_API_KEY on the API server for AI_PROVIDER=anthropic)"
		);
	});

	test("builds the chosen provider's model", () => {
		const cases = [
			["google", { googleApiKey: "g-key" }, "gemini-2.5-flash", "google"],
			[
				"anthropic",
				{ anthropicApiKey: "a-key" },
				"claude-haiku-5-5",
				"anthropic",
			],
			[
				"openrouter",
				{ openrouterApiKey: "o-key" },
				"google/gemini-3.5-flash-lite",
				"openrouter",
			],
		] as const;
		for (const [aiProvider, key, modelId, providerPrefix] of cases) {
			const factory = createAiModelFactory({ aiProvider, ...keys, ...key });
			if (!factory) {
				throw new Error(`${aiProvider}: no factory`);
			}
			const model = factory(modelId);
			if (typeof model === "string") {
				throw new Error(`${aiProvider}: a model id, not a model`);
			}
			expect(model.modelId).toBe(modelId);
			expect(model.provider.startsWith(providerPrefix)).toBe(true);
		}
	});
});

describe("the catalog's assistant flag", () => {
	test("follows the chosen provider's key", () => {
		const base = testConfig();
		expect(catalogFeatures({ ...base, ...keys }).assistant).toBe(false);
		expect(
			catalogFeatures({
				...base,
				...keys,
				aiProvider: "anthropic",
				anthropicApiKey: "a-key",
			}).assistant
		).toBe(true);
		expect(
			catalogFeatures({
				...base,
				...keys,
				aiProvider: "anthropic",
				googleApiKey: "g-key",
			}).assistant
		).toBe(false);
	});
});
