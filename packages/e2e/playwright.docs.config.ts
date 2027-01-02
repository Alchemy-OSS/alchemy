import { join } from "node:path";
import { defineConfig } from "@playwright/test";

import { PHONE } from "./src/lib/phone";

const PORT = 4010;

/**
 * The docs as a phone sees them, on a production build of apps/fumadocs
 * (.github/workflows/docs.yml). Needs no API or database:
 *
 *   (cd apps/fumadocs && bun run build)
 *   cd packages/e2e && bun run docs
 */
export default defineConfig({
	expect: { timeout: 15_000 },
	outputDir: "test-results",
	projects: [{ name: "docs", testDir: "tests/docs", use: PHONE }],
	reporter: [["list"], ["github"]],
	retries: 0,
	timeout: 120_000,
	use: {
		actionTimeout: 15_000,
		baseURL: `http://127.0.0.1:${PORT}`,
		screenshot: "only-on-failure",
	},
	webServer: {
		command: `bun x next start --port ${PORT} --hostname 127.0.0.1`,
		cwd: join(import.meta.dirname, "../../apps/fumadocs"),
		env: { NEXT_TELEMETRY_DISABLED: "1" },
		reuseExistingServer: false,
		stderr: "pipe",
		timeout: 120_000,
		url: `http://127.0.0.1:${PORT}/docs/ai-agents/mcp`,
	},
	workers: 1,
});
