/**
 * Launch guard (security audit 2026-11-27, item 1): a production API
 * refuses to boot unless billing is live and the driver is not `local`.
 */
import { describe, expect, test } from "bun:test";

import { loadConfig } from "../src/config";
import {
	ALLOW_UNBILLED_PRODUCTION_ENV,
	assertNoneDriver,
	assertProductionConfig,
	productionBillingProblems,
} from "../src/production-guard";

const live = {
	billingMode: "subscription",
	nodeEnv: "production",
	polarAccessToken: "polar-access",
	polarServer: "production",
	polarWebhookSecret: "polar-webhook",
	provisionerDriver: "alchemy",
} as const;

const defaults = {
	...live,
	billingMode: "disabled",
	polarAccessToken: null,
	polarServer: "sandbox",
	polarWebhookSecret: null,
	provisionerDriver: "local",
} as const;

/** What varlock hands `loadConfig` for a minimal deploy (schema defaults). */
const env = (overrides: Record<string, unknown>) =>
	({
		BETTER_AUTH_SECRET: "s".repeat(32),
		BETTER_AUTH_URL: "https://api.example.com",
		BILLING_MODE: "disabled",
		CORS_ORIGIN: "https://app.example.com",
		DATABASE_URL: "mongodb://localhost/test",
		MAX_SERVERS_PER_USER: 5,
		NODE_ENV: "development",
		POLAR_PRODUCTS: "{}",
		POLAR_SERVER: "sandbox",
		POLAR_SUCCESS_URL: "https://app.example.com/dashboard",
		PROVISIONER_DRIVER: "local",
		...overrides,
	}) as never;

describe("free trials are off unless asked for", () => {
	test("no TRIAL_ENABLED: off", () => {
		expect(loadConfig(env({})).trialEnabled).toBe(false);
	});

	test('only "1" turns them on', () => {
		expect(loadConfig(env({ TRIAL_ENABLED: 1 })).trialEnabled).toBe(true);
		expect(loadConfig(env({ TRIAL_ENABLED: "1" })).trialEnabled).toBe(true);
		for (const value of [0, "0", "", "true", "yes", "on", 2]) {
			expect(loadConfig(env({ TRIAL_ENABLED: value })).trialEnabled).toBe(
				false
			);
		}
	});
});

describe("Renown cross-promo is off unless asked for (#62)", () => {
	test("no XPROMO_ENABLED: off", () => {
		expect(loadConfig(env({})).xpromoEnabled).toBe(false);
	});

	test('only "1" turns it on', () => {
		expect(loadConfig(env({ XPROMO_ENABLED: 1 })).xpromoEnabled).toBe(true);
		expect(loadConfig(env({ XPROMO_ENABLED: "1" })).xpromoEnabled).toBe(true);
		for (const value of [0, "0", "", "true", 2]) {
			expect(loadConfig(env({ XPROMO_ENABLED: value })).xpromoEnabled).toBe(
				false
			);
		}
	});
});

const liveEnv = {
	BILLING_MODE: "usage",
	HCLOUD_TOKEN: "hcloud",
	NODE_ENV: "production",
	POLAR_ACCESS_TOKEN: "polar-access",
	POLAR_SERVER: "production",
	POLAR_WEBHOOK_SECRET: "polar-webhook",
	PROVISIONER_DRIVER: "alchemy",
};

const messageOf = (run: () => unknown): string => {
	try {
		run();
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
	return "";
};

describe("production billing guard", () => {
	test("nothing is checked outside production", () => {
		for (const nodeEnv of ["development", "test"] as const) {
			expect(productionBillingProblems({ ...defaults, nodeEnv })).toEqual([]);
			expect(() =>
				assertProductionConfig({ ...defaults, nodeEnv }, false)
			).not.toThrow();
		}
	});

	test("live billing with the alchemy driver passes in production", () => {
		expect(productionBillingProblems(live)).toEqual([]);
		expect(() => assertProductionConfig(live, false)).not.toThrow();
		expect(() =>
			assertProductionConfig({ ...live, billingMode: "usage" }, false)
		).not.toThrow();
	});

	test("one error names every failing variable", () => {
		const message = messageOf(() => assertProductionConfig(defaults, false));
		expect(message).toContain("NODE_ENV=production");
		expect(message).toContain('BILLING_MODE="disabled"');
		expect(message).toContain('POLAR_SERVER="sandbox"');
		expect(message).toContain("POLAR_ACCESS_TOKEN is not set");
		expect(message).toContain("POLAR_WEBHOOK_SECRET is not set");
		expect(message).toContain('PROVISIONER_DRIVER="local"');
		expect(message).toContain(`${ALLOW_UNBILLED_PRODUCTION_ENV}=1`);
	});

	test("each variable fails on its own", () => {
		const cases: [Partial<Record<keyof typeof live, unknown>>, string][] = [
			[{ billingMode: "disabled" }, "BILLING_MODE"],
			[{ polarServer: "sandbox" }, "POLAR_SERVER"],
			[{ polarAccessToken: null }, "POLAR_ACCESS_TOKEN"],
			[{ polarWebhookSecret: null }, "POLAR_WEBHOOK_SECRET"],
			[{ provisionerDriver: "local" }, "PROVISIONER_DRIVER"],
		];
		for (const [override, name] of cases) {
			const message = messageOf(() =>
				assertProductionConfig({ ...live, ...override } as never, false)
			);
			expect(message).toContain(name);
			// Only the failing variable is named.
			for (const [, other] of cases) {
				if (other !== name) {
					expect(message).not.toContain(`${other}=`);
					expect(message).not.toContain(`${other} is not set`);
				}
			}
		}
	});

	test("the escape hatch turns the billing problems into a warning", () => {
		const warnings: string[] = [];
		assertProductionConfig(
			{ ...defaults, provisionerDriver: "alchemy" },
			true,
			(message) => warnings.push(message)
		);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain(`${ALLOW_UNBILLED_PRODUCTION_ENV}=1`);
		expect(warnings[0]).toContain("does NOT bill");
		expect(warnings[0]).toContain('BILLING_MODE="disabled"');
		expect(warnings[0]).toContain('POLAR_SERVER="sandbox"');
		// It still warns when billing is live, so it does not stay set.
		assertProductionConfig(live, true, (message) => warnings.push(message));
		expect(warnings).toHaveLength(2);
		expect(warnings[1]).toContain("unset it");
	});

	test("the escape hatch never allows the local driver", () => {
		const message = messageOf(() => assertProductionConfig(defaults, true));
		expect(message).toContain('PROVISIONER_DRIVER="local"');
		expect(message).not.toContain("BILLING_MODE");
	});

	test("without the escape hatch nothing is logged", () => {
		const warnings: string[] = [];
		assertProductionConfig(live, false, (message) => warnings.push(message));
		assertProductionConfig(
			{ ...defaults, nodeEnv: "development" },
			true,
			(message) => warnings.push(message)
		);
		expect(warnings).toEqual([]);
	});
});

describe("PROVISIONER_DRIVER=none boots only with nothing for sale (#96)", () => {
	const none = {
		...liveEnv,
		PROVISIONER_DRIVER: "none",
		SERVER_STARTS_PAUSED: "1",
	};

	test("a production deploy with live billing and paused starts boots", () => {
		const config = loadConfig(env(none));
		expect(config.nodeEnv).toBe("production");
		expect(config.provisionerDriver).toBe("none");
		expect(config.startsPaused).toBe(true);
	});

	test("unpaused starts are refused, in every NODE_ENV", () => {
		for (const NODE_ENV of ["production", "development", "test"]) {
			for (const SERVER_STARTS_PAUSED of [undefined, "", "0", "true"]) {
				const message = messageOf(() =>
					loadConfig(env({ ...none, NODE_ENV, SERVER_STARTS_PAUSED }))
				);
				expect(message).toContain('PROVISIONER_DRIVER="none"');
				expect(message).toContain("SERVER_STARTS_PAUSED must be 1");
			}
		}
	});

	test("free trials are refused", () => {
		const message = messageOf(() =>
			loadConfig(env({ ...none, TRIAL_ENABLED: "1" }))
		);
		expect(message).toContain("TRIAL_ENABLED must be 0");
		expect(message).not.toContain("SERVER_STARTS_PAUSED must be 1");
	});

	test("the escape hatch of the billing checks does not open it", () => {
		expect(() =>
			loadConfig(
				env({
					...none,
					[ALLOW_UNBILLED_PRODUCTION_ENV]: "1",
					SERVER_STARTS_PAUSED: "0",
				})
			)
		).toThrow("SERVER_STARTS_PAUSED must be 1");
	});

	test("the billing checks stay as they are", () => {
		expect(() =>
			loadConfig(env({ ...none, BILLING_MODE: "disabled" }))
		).toThrow('BILLING_MODE="disabled"');
		expect(() =>
			loadConfig(env({ ...none, POLAR_WEBHOOK_SECRET: "" }))
		).toThrow("POLAR_WEBHOOK_SECRET is not set");
	});

	test("the local driver stays refused in production, paused or not", () => {
		expect(() =>
			loadConfig(env({ ...none, PROVISIONER_DRIVER: "local" }))
		).toThrow('PROVISIONER_DRIVER="local"');
	});

	test("other drivers do not need the pause", () => {
		for (const provisionerDriver of ["alchemy", "azure", "local"] as const) {
			expect(() =>
				assertNoneDriver({
					provisionerDriver,
					startsPaused: false,
					trialEnabled: true,
				})
			).not.toThrow();
		}
	});
});

describe("loadConfig applies the production guard", () => {
	test("the dev and e2e stacks boot with billing off and the local driver", () => {
		const config = loadConfig(env({}));
		expect(config.billingMode).toBe("disabled");
		expect(config.provisionerDriver).toBe("local");
		expect(loadConfig(env({ NODE_ENV: "test" })).nodeEnv).toBe("test");
	});

	test("a default production deploy does not boot", () => {
		const message = messageOf(() =>
			loadConfig(
				env({
					HCLOUD_TOKEN: "hcloud",
					NODE_ENV: "production",
					PROVISIONER_DRIVER: "alchemy",
				})
			)
		);
		expect(message).toContain("Refusing to start with NODE_ENV=production");
		expect(message).toContain("BILLING_MODE");
		expect(message).toContain("POLAR_SERVER");
		expect(message).toContain("POLAR_ACCESS_TOKEN");
		expect(message).toContain("POLAR_WEBHOOK_SECRET");
		expect(message).not.toContain("PROVISIONER_DRIVER");
	});

	test("a production deploy with live billing boots", () => {
		const config = loadConfig(env(liveEnv));
		expect(config.billingMode).toBe("usage");
		expect(config.polarServer).toBe("production");
		expect(config.nodeEnv).toBe("production");
	});

	test("the Polar sandbox and a missing webhook secret are refused", () => {
		expect(() =>
			loadConfig(env({ ...liveEnv, POLAR_SERVER: "sandbox" }))
		).toThrow('POLAR_SERVER="sandbox"');
		expect(() =>
			loadConfig(env({ ...liveEnv, POLAR_WEBHOOK_SECRET: " " }))
		).toThrow("POLAR_WEBHOOK_SECRET is not set");
		expect(() =>
			loadConfig(env({ ...liveEnv, PROVISIONER_DRIVER: "local" }))
		).toThrow('PROVISIONER_DRIVER="local"');
	});

	test("only ALLOW_UNBILLED_PRODUCTION=1 lets a sandbox staging deploy boot", () => {
		const staging = { ...liveEnv, POLAR_SERVER: "sandbox" };
		for (const value of [undefined, "", "0", "true", "yes"]) {
			expect(() =>
				loadConfig(env({ ...staging, [ALLOW_UNBILLED_PRODUCTION_ENV]: value }))
			).toThrow("POLAR_SERVER");
		}
		for (const value of ["1", 1]) {
			const config = loadConfig(
				env({ ...staging, [ALLOW_UNBILLED_PRODUCTION_ENV]: value })
			);
			expect(config.polarServer).toBe("sandbox");
		}
	});
});
