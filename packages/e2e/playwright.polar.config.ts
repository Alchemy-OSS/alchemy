import { defineConfig, devices } from "@playwright/test";

import { RUN_TAG } from "./src/polar/run";
import { MAIL_SINK_URL, WEB_URL } from "./src/stack/config";

/**
 * Real checkouts in Polar's sandbox (#20), by hand only: polar-sandbox.yml.
 * `src/polar/main.ts` makes what the run needs in Polar and starts the stack
 * with billing on.
 *
 * No traces, videos or HTML report: they would keep Polar's addresses and
 * headers. Screenshots only.
 */
export default defineConfig({
	expect: { timeout: 15_000 },
	forbidOnly: true,
	outputDir: "test-results/polar",
	// The name becomes part of each buyer's address (BUYER_PREFIX).
	projects: [{ name: RUN_TAG }],
	reporter: [["list"]],
	retries: 0,
	testDir: "tests/polar",
	timeout: 720_000,
	use: {
		...devices["Desktop Chrome"],
		actionTimeout: 15_000,
		baseURL: WEB_URL,
		navigationTimeout: 60_000,
		screenshot: "only-on-failure",
		trace: "off",
		video: "off",
		viewport: { height: 900, width: 1440 },
	},
	webServer: {
		command: "bun src/polar/main.ts",
		gracefulShutdown: { signal: "SIGTERM", timeout: 30_000 },
		reuseExistingServer: false,
		stderr: "pipe",
		stdout: "pipe",
		timeout: 600_000,
		url: `${MAIL_SINK_URL}/ready`,
	},
	// One at a time: Polar limits how often one address may confirm a checkout.
	workers: 1,
});
