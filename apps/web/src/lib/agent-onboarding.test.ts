/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { agentSetupPrompt } from "./agent-onboarding";

describe("agentSetupPrompt", () => {
	test("points the agent at the docs' setup guide", () => {
		expect(agentSetupPrompt("Alchemy", "https://docs.example.com")).toBe(
			"Set up Alchemy for me. Read https://docs.example.com/setup.md and follow its instructions."
		);
	});

	test("uses the deployment's own name", () => {
		expect(
			agentSetupPrompt("Acme Hosting", "https://docs.acme.test")
		).toContain("Set up Acme Hosting for me.");
	});

	test("is hidden without a docs site", () => {
		expect(agentSetupPrompt("Alchemy", null)).toBeNull();
	});
});
