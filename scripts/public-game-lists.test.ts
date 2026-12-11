/**
 * The client apps (web, docs site, phone app, browser extension) list games
 * only through `OFFERED_GAME_LIST` (`@alchemy/shared/game-tier`), never the
 * raw `GAME_LIST`. So a game missing from the passed list
 * (`@alchemy/shared/games-passed`) never shows up in the deploy wizard, the
 * marketing pages, the sitemap, SEO data, the docs or the phone app.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLIENT_APPS = [
	"apps/web",
	"apps/fumadocs",
	"apps/native",
	"apps/extension",
];
const SOURCE_FILE = /\.(ts|tsx)$/;
const TEST_FILE = /\.test\.(ts|tsx)$/;
/** `GAME_LIST` as its own name, not the end of `OFFERED_GAME_LIST`. */
const RAW_GAME_LIST = /(?<![A-Z_])GAME_LIST\b/;

function clientSourceFiles(): string[] {
	const listed = spawnSync("git", ["ls-files", "--", ...CLIENT_APPS], {
		cwd: ROOT,
		encoding: "utf8",
	});
	if (listed.status !== 0) {
		throw new Error(`git ls-files failed: ${listed.stderr}`);
	}
	return listed.stdout
		.split("\n")
		.filter((path) => SOURCE_FILE.test(path) && !TEST_FILE.test(path));
}

describe("public game lists", () => {
	test("no client app source reads the raw GAME_LIST", () => {
		const files = clientSourceFiles();
		expect(files.length).toBeGreaterThan(100);
		const offenders = files.filter((path) =>
			RAW_GAME_LIST.test(readFileSync(join(ROOT, path), "utf8"))
		);
		expect(offenders).toEqual([]);
	});

	test("the pattern tells the raw list from the offered one", () => {
		expect(RAW_GAME_LIST.test("for (const g of GAME_LIST) {")).toBe(true);
		expect(RAW_GAME_LIST.test("import { GAME_LIST } from")).toBe(true);
		expect(RAW_GAME_LIST.test("OFFERED_GAME_LIST.map(")).toBe(false);
	});
});
