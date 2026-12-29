/**
 * Launch guard (security audit 2026-11-27, item 1): the Platform stack
 * fails the plan when the API it deploys would not bill servers for real,
 * so a default deploy cannot give servers away.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
	ALLOW_UNBILLED_PRODUCTION_ENV,
	apiBillingProblems,
	collectApiEnv,
	readPlatformInputs,
	unbilledWarnings,
} from "../src/platform";

const repoRoot = resolve(import.meta.dir, "../../..");
const baseEnv = {
	BETTER_AUTH_SECRET: "s".repeat(32),
	DATABASE_URL: "mongodb://localhost/test",
	HCLOUD_TOKEN: "h",
	PLATFORM_DOMAIN: "example.com",
	PLATFORM_REPO_URL: "https://github.com/example/repo.git",
};
const billingEnv = {
	BILLING_MODE: "subscription",
	POLAR_ACCESS_TOKEN: "polar-access",
	POLAR_SERVER: "production",
	POLAR_WEBHOOK_SECRET: "polar-webhook",
};
const hosts = { apiHost: "api.example.com", appHost: "app.example.com" };

describe("launch guard: the Platform plan requires live billing", () => {
	test("a deploy without billing variables fails and names every one", () => {
		let message = "";
		try {
			collectApiEnv(baseEnv, hosts);
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
		}
		expect(message).toContain("Platform stack");
		expect(message).toContain('BILLING_MODE must be "subscription" or "usage"');
		expect(message).toContain('POLAR_SERVER must be "production"');
		expect(message).toContain("POLAR_ACCESS_TOKEN is not set");
		expect(message).toContain("POLAR_WEBHOOK_SECRET is not set");
		expect(message).toContain(`${ALLOW_UNBILLED_PRODUCTION_ENV}=1`);
		expect(() => readPlatformInputs(baseEnv)).toThrow("BILLING_MODE");
	});

	test("live billing passes and reaches the API env", () => {
		for (const mode of ["subscription", "usage"]) {
			const apiEnv = collectApiEnv(
				{ ...baseEnv, ...billingEnv, BILLING_MODE: mode },
				hosts
			);
			expect(apiEnv.BILLING_MODE).toBe(mode);
			expect(apiEnv.POLAR_SERVER).toBe("production");
			expect(apiEnv.POLAR_WEBHOOK_SECRET).toBe("polar-webhook");
			expect(apiEnv.NODE_ENV).toBe("production");
			expect(apiEnv[ALLOW_UNBILLED_PRODUCTION_ENV]).toBeUndefined();
		}
	});

	test("each wrong value fails on its own", () => {
		const cases: [Record<string, string>, string][] = [
			[{ BILLING_MODE: "disabled" }, "BILLING_MODE"],
			[{ BILLING_MODE: "" }, "BILLING_MODE"],
			[{ POLAR_SERVER: "sandbox" }, "POLAR_SERVER"],
			[{ POLAR_SERVER: "" }, "POLAR_SERVER"],
			[{ POLAR_ACCESS_TOKEN: "" }, "POLAR_ACCESS_TOKEN"],
			[{ POLAR_WEBHOOK_SECRET: " " }, "POLAR_WEBHOOK_SECRET"],
			[{ PROVISIONER_DRIVER: "local" }, "PROVISIONER_DRIVER"],
			[{ PLATFORM_API_ENV_BILLING_MODE: "disabled" }, "BILLING_MODE"],
		];
		for (const [override, name] of cases) {
			expect(() =>
				collectApiEnv({ ...baseEnv, ...billingEnv, ...override }, hosts)
			).toThrow(name);
		}
	});

	test("the staging escape hatch skips the billing checks, warns and reaches the API", () => {
		const staging = {
			...baseEnv,
			[ALLOW_UNBILLED_PRODUCTION_ENV]: "1",
			POLAR_SERVER: "sandbox",
		};
		const apiEnv = collectApiEnv(staging, hosts);
		expect(apiEnv[ALLOW_UNBILLED_PRODUCTION_ENV]).toBe("1");
		expect(apiEnv.BILLING_MODE).toBeUndefined();
		const warnings = readPlatformInputs(staging).warnings.join("\n");
		expect(warnings).toContain(`${ALLOW_UNBILLED_PRODUCTION_ENV}=1`);
		expect(warnings).toContain("staging");
		// Only "1" turns it on.
		expect(() =>
			collectApiEnv(
				{ ...baseEnv, [ALLOW_UNBILLED_PRODUCTION_ENV]: "true" },
				hosts
			)
		).toThrow("BILLING_MODE");
		// The local driver is refused even with the escape hatch.
		expect(() =>
			collectApiEnv({ ...staging, PROVISIONER_DRIVER: "local" }, hosts)
		).toThrow("PROVISIONER_DRIVER");
		expect(unbilledWarnings({ ...billingEnv })).toEqual([]);
	});

	test("apiBillingProblems lists one entry per variable", () => {
		expect(
			apiBillingProblems({ ...billingEnv, PROVISIONER_DRIVER: "alchemy" })
		).toEqual([]);
		expect(apiBillingProblems({ PROVISIONER_DRIVER: "alchemy" })).toHaveLength(
			4
		);
		expect(apiBillingProblems({})).toHaveLength(5);
	});

	test("Security PW2: the price watch's Polar write switch reaches the API only through the explicit override", () => {
		const name = "PRICE_WATCH_POLAR_WRITE";
		const live = { ...baseEnv, ...billingEnv };
		expect(collectApiEnv(live, hosts)[name]).toBeUndefined();
		// Set in the deploy environment by mistake: not forwarded, the API stays off.
		expect(
			collectApiEnv({ ...live, [name]: "1" }, hosts)[name]
		).toBeUndefined();
		expect(
			collectApiEnv({ ...live, [`PLATFORM_API_ENV_${name}`]: "1" }, hosts)[name]
		).toBe("1");
		const workflow = readFileSync(
			join(repoRoot, ".github/workflows/platform.yml"),
			"utf8"
		);
		expect(workflow).not.toContain(name);
	});

	test("auto top-up of credits reaches the API only through the explicit override", () => {
		const name = "CREDITS_AUTO_TOPUP";
		const live = { ...baseEnv, ...billingEnv };
		expect(
			collectApiEnv({ ...live, [name]: "1" }, hosts)[name]
		).toBeUndefined();
		expect(
			collectApiEnv({ ...live, [`PLATFORM_API_ENV_${name}`]: "1" }, hosts)[name]
		).toBe("1");
	});

	test("the deploy workflow passes both variables without a default", () => {
		const workflow = readFileSync(
			join(repoRoot, ".github/workflows/platform.yml"),
			"utf8"
		);
		const deploy = workflow.slice(workflow.indexOf("  deploy:"));
		for (const name of [
			"BILLING_MODE",
			"POLAR_SERVER",
			ALLOW_UNBILLED_PRODUCTION_ENV,
		]) {
			expect(deploy).toContain(`      ${name}: \${{ vars.${name} }}`);
		}
	});
});
