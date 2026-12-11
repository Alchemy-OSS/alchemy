/**
 * Egg importer, command line side. The fixtures in scripts/fixtures/eggs are
 * small eggs written for these tests in the PTDL_v2 format, not real eggs.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	draftText,
	EGG_MAX_BYTES,
	importEggText,
	parseImportEggArgs,
	readEggFile,
	sourceFromArgs,
	writeDraftFile,
} from "./import-egg";

const FIXTURES = join(import.meta.dir, "fixtures", "eggs");
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

const SOURCE_ARGS = [
	"--repo",
	"https://github.com/example/eggs",
	"--path",
	"fixture/egg-test-game.json",
	"--commit",
	"0547150ac32eceac7a1aefb2353aae36b5d2f321",
	"--licence",
	"MIT",
	"--copyright",
	"Copyright (c) 2024 Somebody and Contributors",
];

describe("command line", () => {
	test("the file, the id and the options are read", () => {
		const args = parseImportEggArgs([
			"egg.json",
			"--id",
			"fixture-game",
			"--out",
			"draft.json",
		]);
		expect(args).toEqual({
			file: "egg.json",
			options: { id: "fixture-game", out: "draft.json" },
		});
	});

	test("bad command lines are refused with a message", () => {
		expect(() => parseImportEggArgs([])).toThrow("exactly one egg file");
		expect(() => parseImportEggArgs(["a.json", "b.json", "--id", "x"])).toThrow(
			"exactly one egg file"
		);
		expect(() => parseImportEggArgs(["a.json"])).toThrow("--id");
		expect(() => parseImportEggArgs(["a.json", "--id"])).toThrow(
			"needs a value"
		);
		expect(() => parseImportEggArgs(["a.json", "--id", "--out"])).toThrow(
			"needs a value"
		);
		expect(() => parseImportEggArgs(["a.json", "--run", "x"])).toThrow(
			"Unknown option --run"
		);
	});

	test("the source is all of its five parts or nothing", () => {
		expect(sourceFromArgs({ id: "x" })).toBeUndefined();
		const full = parseImportEggArgs(["a.json", "--id", "x", ...SOURCE_ARGS]);
		expect(sourceFromArgs(full.options)).toEqual({
			commit: "0547150ac32eceac7a1aefb2353aae36b5d2f321",
			copyright: "Copyright (c) 2024 Somebody and Contributors",
			licence: "MIT",
			path: "fixture/egg-test-game.json",
			repo: "https://github.com/example/eggs",
		});
		expect(() => sourceFromArgs({ id: "x", repo: "https://x" })).toThrow(
			"or none of them"
		);
	});
});

describe("importing a fixture egg", () => {
	const args = parseImportEggArgs([
		"egg-test-game.json",
		"--id",
		"fixture-game",
		...SOURCE_ARGS,
	]);

	test("a standard egg becomes a draft with a list to check", () => {
		const result = importEggText(fixture("egg-test-game.json"), args);
		if (!result.ok) {
			throw new Error(result.reasons.join("; "));
		}
		expect(result.draft.id).toBe("fixture-game");
		expect(result.draft.runtime).toEqual({
			appId: 424_242,
			kind: "steam",
			launch: [
				"./fixture_server",
				"-batchmode",
				"-port",
				"{{PORT_game}}",
				"-maxplayers",
				"{{MAX_PLAYERS}}",
				"+password",
				"{{SERVER_PASSWORD}}",
			],
		});
		expect(result.draft.stop).toEqual({ signal: "INT" });
		expect(result.draft.source).toMatchObject({
			kind: "import",
			licence: "MIT",
		});
		expect(result.checkByHand.length).toBeGreaterThan(5);
		expect(result.checkByHand.join("\n")).toContain("ports:");
	});

	test("the draft text has no script, no egg prose and sorted keys", () => {
		const result = importEggText(fixture("egg-test-game.json"), args);
		if (!result.ok) {
			throw new Error(result.reasons.join("; "));
		}
		const text = draftText(result.draft);
		expect(text.endsWith("}\n")).toBe(true);
		expect(text).toContain('\t"configFiles": [');
		for (const part of [
			"steamcmd.sh",
			"curl",
			"/mnt/server",
			"Fixture description",
			"Fixture text",
		]) {
			expect(text).not.toContain(part);
		}
		const keys = Object.keys(JSON.parse(text) as Record<string, unknown>);
		expect(keys).toEqual([...keys].sort((a, b) => a.localeCompare(b)));
	});

	test("an egg with its own install steps is refused", () => {
		const result = importEggText(fixture("egg-test-custom-install.json"), args);
		expect(result.ok).toBe(false);
		expect(!result.ok && result.reasons.join("\n")).toContain(
			"outside the standard SteamCMD pattern"
		);
	});

	test("a file that is not JSON is refused", () => {
		const result = importEggText("#!/bin/bash\necho hi", args);
		expect(result).toEqual({ ok: false, reasons: ["the file is not JSON"] });
	});
});

describe("files", () => {
	const args = parseImportEggArgs(["egg.json", "--id", "fixture-game"]);
	let folder = "";

	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), "import-egg-"));
	});
	afterEach(() => {
		rmSync(folder, { force: true, recursive: true });
	});

	test("an egg file larger than the limit is refused before it is read", () => {
		const big = join(folder, "big.json");
		writeFileSync(big, "x".repeat(EGG_MAX_BYTES + 1));
		expect(() => readEggFile(big)).toThrow(`at most ${EGG_MAX_BYTES}`);
		expect(importEggText("x".repeat(EGG_MAX_BYTES + 1), args)).toEqual({
			ok: false,
			reasons: [`the file is larger than ${EGG_MAX_BYTES} bytes`],
		});
	});

	test("a folder is not an egg file, a fixture is read", () => {
		expect(() => readEggFile(folder)).toThrow("is not a file");
		expect(readEggFile(join(FIXTURES, "egg-test-game.json"))).toBe(
			fixture("egg-test-game.json")
		);
	});

	test("the draft is never written over an existing file", () => {
		const out = join(folder, "draft.json");
		expect(writeDraftFile(out, "first\n")).toBe(true);
		expect(writeDraftFile(out, "second\n")).toBe(false);
		expect(readFileSync(out, "utf8")).toBe("first\n");
	});
});
