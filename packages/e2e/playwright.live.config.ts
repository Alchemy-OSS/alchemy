import { defineConfig } from "@playwright/test";

import { PHONE } from "./src/lib/phone";

/**
 * The live site as a visitor's phone sees it, signed out and read-only
 * (.github/workflows/live-phone.yml). Signed-in screens are checked by the
 * suite on the stack inside the runner instead.
 */
export default defineConfig({
	expect: { timeout: 15_000 },
	outputDir: "test-results",
	projects: [
		{ name: "live-phone", testDir: "tests/live", use: PHONE },
		{
			name: "live-docs",
			testDir: "tests/docs",
			use: {
				...PHONE,
				baseURL: process.env.LIVE_DOCS || "https://alchemy-docs.titan.tf",
			},
		},
	],
	reporter: [["list"], ["github"]],
	retries: 0,
	timeout: 120_000,
	use: {
		actionTimeout: 15_000,
		baseURL: process.env.LIVE_SITE || "https://alchemy.titan.tf",
		screenshot: "only-on-failure",
	},
	workers: 2,
});
