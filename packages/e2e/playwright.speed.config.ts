import { defineConfig, devices } from "@playwright/test";

import base from "./playwright.config";

/**
 * How fast the signed-in pages are (#56): the "signed-in" job of speed.yml.
 * It runs on the same stack as the suite, with a demo account made for the
 * run, and measures instead of checking. One worker and no trace, video or
 * screenshot: each of them would slow the page down.
 *
 *   cd packages/e2e && CI=true E2E_WEB_MODE=start bun run speed
 */
export default defineConfig({
	...base,
	outputDir: "test-results/speed",
	projects: [
		{
			name: "speed",
			testDir: "tests/speed",
			use: { ...devices["Desktop Chrome"] },
		},
	],
	reporter: [["list"]],
	timeout: 1_800_000,
	use: {
		...base.use,
		screenshot: "off",
		trace: "off",
		video: "off",
	},
	workers: 1,
});
