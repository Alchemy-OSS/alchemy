import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.BACK_STATE_PORT ?? 3918);
const WEB_DIR = fileURLToPath(new URL("../../apps/web", import.meta.url));

const DESKTOP = {
	...devices["Desktop Chrome"],
	viewport: { height: 900, width: 1440 },
};
const PHONE = {
	...devices["Desktop Chrome"],
	deviceScaleFactor: 3,
	hasTouch: true,
	isMobile: true,
	viewport: { height: 844, width: 390 },
};

/**
 * Choices kept through Back, Forward and reload on the public pages (pricing
 * estimator, host comparison, plan cards and plan table; the home hero's
 * "For agents" tab). Needs no API or database: it runs `next start` on a
 * production build of apps/web made with a docs URL, so the home hero shows
 * its tabs. `next start` checks the same env again, so the run gets it too:
 *
 *   export NEXT_PUBLIC_SERVER_URL=https://api.example.com
 *   export NEXT_PUBLIC_DOCS_URL=https://docs.example.com
 *   (cd apps/web && bun run build)
 *   cd packages/e2e && bunx playwright test -c playwright.back-state.config.ts
 *
 * Screenshots go to test-results/back-state-shots.
 */
export default defineConfig({
	expect: { timeout: 15_000 },
	forbidOnly: Boolean(process.env.CI),
	fullyParallel: true,
	outputDir: "test-results/back-state",
	projects: [
		{ name: "desktop-light", use: { ...DESKTOP, colorScheme: "light" } },
		{ name: "desktop-dark", use: { ...DESKTOP, colorScheme: "dark" } },
		{ name: "phone-light", use: { ...PHONE, colorScheme: "light" } },
		{ name: "phone-dark", use: { ...PHONE, colorScheme: "dark" } },
	],
	reporter: [["list"]],
	retries: 0,
	testDir: "tests/back-state",
	timeout: 180_000,
	use: {
		actionTimeout: 15_000,
		baseURL: `http://127.0.0.1:${PORT}`,
		navigationTimeout: 60_000,
		screenshot: "only-on-failure",
		trace: "retain-on-failure",
	},
	webServer: {
		command: `bun x next start --port ${PORT} --hostname 127.0.0.1`,
		cwd: WEB_DIR,
		env: { NEXT_TELEMETRY_DISABLED: "1" },
		reuseExistingServer: !process.env.CI,
		stderr: "pipe",
		stdout: "pipe",
		timeout: 120_000,
		url: `http://127.0.0.1:${PORT}/pricing`,
	},
	workers: 2,
});
