import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { E2E_PACKAGE_ROOT } from "../stack/config";

const LIST_TIMEOUT_MS = 120_000;
const PROJECTS = ["core", "v5", "v6", "v7", "flows-desktop", "flows-phone"];

/**
 * Playwright loads the specs, and everything of `@alchemy/shared` they
 * import, under Node. The rest of the repository runs under Bun, which accepts
 * modules Node refuses (a JSON import without `type: "json"`, for one), so
 * only this test notices before the nightly run does. `--list` needs no
 * browser and starts no stack.
 */
test(
	"Node loads every Playwright spec",
	() => {
		const require = createRequire(join(E2E_PACKAGE_ROOT, "package.json"));
		const cli = join(
			dirname(require.resolve("@playwright/test/package.json")),
			"cli.js"
		);
		const result = spawnSync("node", [cli, "test", "--list"], {
			cwd: E2E_PACKAGE_ROOT,
			encoding: "utf8",
			timeout: LIST_TIMEOUT_MS,
		});
		const output = `${result.stdout}\n${result.stderr}`;
		expect(result.status, output).toBe(0);
		for (const project of PROJECTS) {
			expect(output).toContain(`[${project}]`);
		}
	},
	LIST_TIMEOUT_MS
);
