import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { npmPurl, parseBunLock, resolvedPackages } from "./submit-dependencies";

const LOCK = `{
  "lockfileVersion": 2,
  "workspaces": {
    "": { "name": "alchemy", "devDependencies": { "typescript": "^6.0.3", }, },
    "apps/web": { "name": "web", "dependencies": { "@alchemy/shared": "workspace:*", "next": "16.0.0", }, },
  },
  "packages": {
    "@alchemy/shared": ["@alchemy/shared@workspace:packages/shared"],
    "next": ["next@16.0.0", "", { "dependencies": { "@next/env": "16.0.0" } }, "sha512-a"],
    "@next/env": ["@next/env@16.0.0", "", {}, "sha512-b"],
    "typescript": ["typescript@6.0.3", "", {}, "sha512-c"],
    "web/typescript": ["typescript@6.0.3", "", {}, "sha512-c"],
    "left-pad": ["left-pad@github:someone/left-pad#abc123", {}],
  },
}`;

describe("npmPurl", () => {
	test("plain, scoped and prerelease names", () => {
		expect(npmPurl("next@16.0.0")).toBe("pkg:npm/next@16.0.0");
		expect(npmPurl("@next/env@16.0.0")).toBe("pkg:npm/%40next/env@16.0.0");
		expect(npmPurl("alchemy@2.0.0-beta.83")).toBe(
			"pkg:npm/alchemy@2.0.0-beta.83"
		);
	});

	test("workspace, git and malformed specs are skipped", () => {
		expect(npmPurl("@alchemy/shared@workspace:packages/shared")).toBeNull();
		expect(npmPurl("left-pad@github:someone/left-pad#abc123")).toBeNull();
		expect(npmPurl("@scope")).toBeNull();
	});
});

describe("resolvedPackages", () => {
	test("registry packages only, direct when a workspace lists them", () => {
		expect(resolvedPackages(parseBunLock(LOCK))).toEqual({
			"pkg:npm/%40next/env@16.0.0": {
				package_url: "pkg:npm/%40next/env@16.0.0",
				relationship: "indirect",
			},
			"pkg:npm/next@16.0.0": {
				package_url: "pkg:npm/next@16.0.0",
				relationship: "direct",
			},
			"pkg:npm/typescript@6.0.3": {
				package_url: "pkg:npm/typescript@6.0.3",
				relationship: "direct",
			},
		});
	});

	test("the real bun.lock parses and yields packages", () => {
		const lock = readFileSync(join(import.meta.dir, "..", "bun.lock"), "utf8");
		const resolved = resolvedPackages(parseBunLock(lock));
		expect(Object.keys(resolved).length).toBeGreaterThan(500);
	});
});
