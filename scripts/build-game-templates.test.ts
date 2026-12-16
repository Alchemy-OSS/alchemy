/**
 * Game template build: the generated index and notices, and that the files
 * in the repo are fresh and every template passes its checks.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
	INDEX_FILE,
	NOTICES_FILE,
	noticeTemplates,
	readTemplateFiles,
	renderIndex,
	renderNotices,
	TEMPLATES_DIR,
	templateFileProblems,
} from "./build-game-templates";

const COMMIT = "0547150ac32eceac7a1aefb2353aae36b5d2f321";
const COPYRIGHT =
	"Copyright (c) 2024 Michael Parker <parker@parkervcp.com> and Contributors";

/** LF line endings: a Windows checkout may convert the files in the repo to CRLF. */
function lf(text: string): string {
	return text.replaceAll("\r\n", "\n");
}

function inTempDir<T>(
	files: Record<string, string>,
	run: (dir: string) => T
): T {
	const dir = mkdtempSync(join(tmpdir(), "game-templates-"));
	try {
		for (const [name, text] of Object.entries(files)) {
			writeFileSync(join(dir, name), text);
		}
		return run(dir);
	} finally {
		rmSync(dir, { force: true, recursive: true });
	}
}

describe("the generated files in the repo", () => {
	const files = readTemplateFiles(TEMPLATES_DIR);

	test("the index is fresh", () => {
		expect(lf(readFileSync(INDEX_FILE, "utf8"))).toBe(lf(renderIndex(files)));
	});

	test("the notices file is fresh", () => {
		expect(lf(readFileSync(NOTICES_FILE, "utf8"))).toBe(
			lf(renderNotices(noticeTemplates(files)))
		);
	});

	test("every template passes its checks", async () => {
		expect(files.length).toBeGreaterThan(0);
		expect(await templateFileProblems(files)).toEqual([]);
	});

	test("the notices carry the licence of every imported template", () => {
		const notices = readFileSync(NOTICES_FILE, "utf8");
		const imported = noticeTemplates(files);
		expect(imported.length).toBeGreaterThan(0);
		for (const template of imported) {
			expect(notices).toContain(`\`${template.file}\``);
			expect(notices).toContain(template.source.path);
			expect(notices).toContain(template.source.commit);
			expect(notices).toContain(template.source.copyright);
		}
		expect(notices).toContain("Permission is hereby granted, free of charge");
		expect(notices).toContain(
			"The above copyright notice and this permission notice shall be included"
		);
		expect(notices).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
		expect(notices).toContain(COPYRIGHT);
	});
});

describe("renderIndex", () => {
	test("no template", () => {
		const text = renderIndex([]);
		expect(text).toContain("export const GAME_TEMPLATE_IDS = [] as const;");
		expect(text).toContain("}[] = [];");
		expect(text).not.toContain("import ");
		expect(text.endsWith(";\n")).toBe(true);
	});

	test("one import, one id and one entry per file, in the order given", () => {
		const text = renderIndex([
			{ file: "7dtd.json", id: "7dtd" },
			{ file: "css.json", id: "css" },
		]);
		expect(text).toContain(
			'import file0 from "./7dtd.json" with { type: "json" };'
		);
		expect(text).toContain(
			'import file1 from "./css.json" with { type: "json" };'
		);
		expect(text).toContain(
			'export const GAME_TEMPLATE_IDS = ["7dtd", "css"] as const;'
		);
		expect(text).toContain(
			'\t{ file: "7dtd.json", id: "7dtd", template: file0 },'
		);
		expect(text).toContain(
			'\t{ file: "css.json", id: "css", template: file1 },'
		);
		expect(text).toContain("Do not edit by hand");
	});
});

describe("readTemplateFiles", () => {
	test("takes <id>.json files in name order and nothing else", () => {
		const found = inTempDir(
			{
				"a-game.json": '{"id":"a-game"}',
				"a.draft.json": '{"id":"a"}',
				"b-game.json": '{"id":"b-game"}',
				"index.ts": "export {};",
				"Notes.json": "{}",
				"README.md": "x",
			},
			(dir) => readTemplateFiles(dir).map((entry) => entry.file)
		);
		expect(found).toEqual(["a-game.json", "b-game.json"]);
	});

	test("a file that is not JSON, or whose id is not its name, stops the build", () => {
		expect(() =>
			inTempDir({ "a-game.json": "{ nope" }, (dir) => readTemplateFiles(dir))
		).toThrow("a-game.json: not valid JSON");
		expect(() =>
			inTempDir({ "a-game.json": '{"id":"other"}' }, (dir) =>
				readTemplateFiles(dir)
			)
		).toThrow("a-game.json: the id in the file (other)");
		expect(() =>
			inTempDir({ "a-game.json": "null" }, (dir) => readTemplateFiles(dir))
		).toThrow("a-game.json");
	});
});

describe("renderNotices", () => {
	const template = (file: string, name: string, patch = {}) => ({
		file,
		name,
		source: {
			commit: COMMIT,
			copyright: COPYRIGHT,
			licence: "MIT",
			path: `folder/egg-${file}`,
			repo: "https://github.com/pelican-eggs/games-steamcmd",
			...patch,
		},
	});

	test("one section per repository, licence and copyright line", () => {
		const text = renderNotices([
			template("a.json", "Game A"),
			template("b.json", "Game B"),
			template("c.json", "Game C", {
				copyright: "Copyright (c) 2024 Somebody Else",
				repo: "https://github.com/example/eggs",
			}),
		]);
		expect(text.match(/^## /gm)).toHaveLength(2);
		expect(text).toContain("## pelican-eggs/games-steamcmd");
		expect(text).toContain("## example/eggs");
		expect(text).toContain("| Game A | `a.json` | `folder/egg-a.json` |");
		expect(text.match(/Permission is hereby granted/g)).toHaveLength(2);
		expect(text).toContain("Copyright (c) 2024 Somebody Else");
	});

	test("a licence without a text here stops the build", () => {
		expect(() =>
			renderNotices([template("a.json", "Game A", { licence: "AGPL-3.0" })])
		).toThrow('no licence text for "AGPL-3.0"');
	});

	test("templates of our own need no notice", () => {
		const own = noticeTemplates([
			{
				file: "own.json",
				id: "own",
				raw: {
					name: "Own",
					source: { kind: "own", references: ["https://x"] },
				},
			},
		]);
		expect(own).toEqual([]);
		expect(renderNotices(own)).toContain(
			"No game template was imported from another project."
		);
	});
});
