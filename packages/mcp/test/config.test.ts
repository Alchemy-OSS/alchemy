import { describe, expect, test } from "bun:test";
import packageJson from "../package.json" with { type: "json" };
import {
	ACTIONS_ENV,
	API_KEY_ENV,
	API_URL_ENV,
	ConfigError,
	PURCHASES_ENV,
	readConfig,
} from "../src/config";
import { VERSION } from "../src/version";
import { KEY } from "./helpers";

const ADDRESS = "https://api.test";

describe("readConfig", () => {
	test("a missing or empty key is a clear start-up error", () => {
		for (const env of [
			{ ALCHEMY_API_URL: ADDRESS },
			{ ALCHEMY_API_KEY: "", ALCHEMY_API_URL: ADDRESS },
			{ ALCHEMY_API_KEY: "   ", ALCHEMY_API_URL: ADDRESS },
		]) {
			expect(() => readConfig(env)).toThrow(ConfigError);
			expect(() => readConfig(env)).toThrow("ALCHEMY_API_KEY is not set");
			expect(() => readConfig(env)).toThrow("Account, API keys");
		}
	});

	test("a value that is not an Alchemy key is refused without repeating it", () => {
		const wrong = "sk-live-some-other-secret-0123456789";
		let message = "";
		try {
			readConfig({ ALCHEMY_API_KEY: wrong, ALCHEMY_API_URL: ADDRESS });
		} catch (error) {
			message = error instanceof Error ? error.message : "";
		}
		expect(message).toContain("does not look like an Alchemy API key");
		expect(message).not.toContain(wrong);
		expect(message).not.toContain("sk-live");
	});

	test("reads the key from the environment and trims it", () => {
		expect(
			readConfig({ ALCHEMY_API_KEY: `  ${KEY}\n`, ALCHEMY_API_URL: ADDRESS })
				.apiKey
		).toBe(KEY);
	});

	test("a missing or empty address is a clear start-up error, with no built-in host", () => {
		for (const env of [
			{ ALCHEMY_API_KEY: KEY },
			{ ALCHEMY_API_KEY: KEY, ALCHEMY_API_URL: "" },
			{ ALCHEMY_API_KEY: KEY, ALCHEMY_API_URL: "  " },
		]) {
			let message = "";
			try {
				readConfig(env);
			} catch (error) {
				expect(error).toBeInstanceOf(ConfigError);
				message = error instanceof Error ? error.message : "";
			}
			expect(message).toContain("ALCHEMY_API_URL is not set");
			expect(message).not.toContain(KEY);
		}
	});

	test("reads the address from the environment and trims it", () => {
		expect(
			readConfig({ ALCHEMY_API_KEY: KEY, ALCHEMY_API_URL: ` ${ADDRESS}\n` })
				.apiUrl
		).toBe(ADDRESS);
	});

	test("the key does not show when the config is printed", () => {
		const config = readConfig({
			ALCHEMY_API_KEY: KEY,
			ALCHEMY_API_URL: ADDRESS,
			ALCHEMY_MCP_ACTIONS: "1",
		});
		expect(JSON.parse(JSON.stringify(config))).toEqual({
			actionsEnabled: true,
			apiUrl: ADDRESS,
			purchasesEnabled: false,
		});
		expect(Object.keys(config).sort()).toEqual([
			"actionsEnabled",
			"apiUrl",
			"purchasesEnabled",
		]);
		expect(JSON.stringify(config)).not.toContain("agc_");
		expect(Bun.inspect(config)).not.toContain("agc_");
	});

	test("actions are off unless the variable is exactly 1", () => {
		const off = [undefined, "", "0", "true", "yes", "on", "11", "1.0"];
		for (const value of off) {
			const config = readConfig({
				ALCHEMY_API_KEY: KEY,
				ALCHEMY_API_URL: ADDRESS,
				ALCHEMY_MCP_ACTIONS: value,
			});
			expect(config.actionsEnabled).toBe(false);
		}
		expect(
			readConfig({
				ALCHEMY_API_KEY: KEY,
				ALCHEMY_API_URL: ADDRESS,
				ALCHEMY_MCP_ACTIONS: "1",
			}).actionsEnabled
		).toBe(true);
		expect(
			readConfig({
				ALCHEMY_API_KEY: KEY,
				ALCHEMY_API_URL: ADDRESS,
				ALCHEMY_MCP_ACTIONS: " 1 ",
			}).actionsEnabled
		).toBe(true);
	});

	test("purchases are off unless the variable is exactly 1", () => {
		for (const value of [undefined, "", "0", "true", "yes", "11"]) {
			const config = readConfig({
				ALCHEMY_API_KEY: KEY,
				ALCHEMY_API_URL: ADDRESS,
				ALCHEMY_MCP_ACTIONS: "1",
				ALCHEMY_MCP_PURCHASES: value,
			});
			expect(config.purchasesEnabled).toBe(false);
		}
		const on = readConfig({
			ALCHEMY_API_KEY: KEY,
			ALCHEMY_API_URL: ADDRESS,
			ALCHEMY_MCP_PURCHASES: " 1 ",
		});
		expect(on.purchasesEnabled).toBe(true);
		// Purchases never turn actions on by themselves.
		expect(on.actionsEnabled).toBe(false);
	});

	test("the variable names are the documented ones", () => {
		expect(API_KEY_ENV).toBe("ALCHEMY_API_KEY");
		expect(API_URL_ENV).toBe("ALCHEMY_API_URL");
		expect(ACTIONS_ENV).toBe("ALCHEMY_MCP_ACTIONS");
		expect(PURCHASES_ENV).toBe("ALCHEMY_MCP_PURCHASES");
	});
});

test("VERSION matches package.json", () => {
	expect(VERSION).toBe(packageJson.version);
});
