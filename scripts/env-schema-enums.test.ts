import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ROOT, SCHEMA_FILES } from "./check-env-docs";

/**
 * varlock 1.18 reads an unquoted enum item that looks like a number or a
 * boolean (`enum(0, 1)`) as that value, while every env value is a string,
 * so "1" from the process env was refused and the server image failed its
 * start test with SERVER_STARTS_PAUSED=1. Enum items must be quoted
 * (`enum("0", "1")`) unless they are plain words.
 *
 * The guard reads every schema; the flag test runs the real varlock CLI on
 * the decorator lines of apps/server/.env.schema, copied as they are.
 */

const ENUM = /@type=enum\(([^)]*)\)/;
const BARE_LITERAL = /^(?:-?\d+(?:\.\d+)?|true|false|null|undefined)$/;
const LINES = /\r?\n/;
const NAME_LINE = /^([A-Z][A-Z0-9_]*)=/;
const QUOTED = /^"(.*)"$/;
const NOT_IN_LIST = /not in list of possible values/g;

interface SchemaItem {
	decorators: string;
	name: string;
}

/** Each `NAME=` with the decorator comment line right above it. */
const schemaItems = (text: string): SchemaItem[] => {
	const lines = text.split(LINES);
	const items: SchemaItem[] = [];
	for (const [index, line] of lines.entries()) {
		const name = NAME_LINE.exec(line)?.[1];
		const above = lines[index - 1] ?? "";
		if (name && above.startsWith("#") && above.includes("@")) {
			items.push({ decorators: above, name });
		}
	}
	return items;
};

const enumItems = (decorators: string): string[] | null => {
	const list = ENUM.exec(decorators)?.[1];
	return list === undefined ? null : list.split(",").map((item) => item.trim());
};

/** `file:line item` for every unquoted enum item varlock would not read as a string. */
const bareEnumItems = (file: string, text: string): string[] =>
	text
		.split(LINES)
		.flatMap((line, index) =>
			(enumItems(line) ?? [])
				.filter((item) => BARE_LITERAL.test(item))
				.map((item) => `${file}:${index + 1} ${item}`)
		);

describe("env schema enum items", () => {
	test("no schema has an unquoted number or boolean enum item", () => {
		const found = SCHEMA_FILES.flatMap((file) =>
			bareEnumItems(file, readFileSync(join(ROOT, file), "utf8"))
		);
		expect(found).toEqual([]);
	});

	test("the guard finds the f8be286f form and passes the quoted one", () => {
		expect(bareEnumItems("x", "# @type=enum(0, 1)\nA=\n")).toEqual([
			"x:1 0",
			"x:1 1",
		]);
		expect(bareEnumItems("x", "# @type=enum(true, no)\n")).toEqual([
			"x:1 true",
		]);
		expect(
			bareEnumItems("x", '# @type=enum("0", "1")\n# @type=enum(a, b2)\n')
		).toEqual([]);
	});
});

const serverSchema = readFileSync(
	join(ROOT, "apps/server/.env.schema"),
	"utf8"
);
const FLAGS = schemaItems(serverSchema).filter((item) => {
	const values = enumItems(item.decorators)?.map((value) =>
		value.replace(QUOTED, "$1")
	);
	return values?.length === 2 && values.includes("0") && values.includes("1");
});

const VARLOCK_CLI = join(ROOT, "node_modules", "varlock", "bin", "cli.js");
const dir = mkdtempSync(join(tmpdir(), "alchemy-env-enum-"));
writeFileSync(
	join(dir, ".env.schema"),
	[
		"# @defaultRequired=false",
		"# ---",
		...FLAGS.flatMap((flag) => [flag.decorators, `${flag.name}=`]),
		"",
	].join("\n")
);
afterAll(() => rmSync(dir, { force: true, recursive: true }));

/** `varlock load` on the flag schema with `value` for every flag in the process env. */
const load = (value: string) => {
	const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
	for (const flag of FLAGS) {
		env[flag.name] = value;
	}
	const run = spawnSync(
		process.execPath,
		[
			VARLOCK_CLI,
			"load",
			"--format",
			"json",
			"--show-all",
			"--path",
			`${dir}/`,
		],
		{ cwd: dir, encoding: "utf8", env }
	);
	return {
		code: run.status,
		json: run.stdout,
		output: `${run.stdout}${run.stderr}`,
	};
};

describe("server 0/1 flags through varlock", () => {
	test("the server schema's 0/1 flags are all found", () => {
		expect(FLAGS.map((flag) => flag.name)).toEqual(
			expect.arrayContaining([
				"ALLOW_UNBILLED_PRODUCTION",
				"CREDITS_AUTO_TOPUP",
				"INFRA_HOST_KEYS",
				"PRICE_WATCH_POLAR_WRITE",
				"SERVER_STARTS_PAUSED",
			])
		);
	});

	for (const value of ["1", "0"]) {
		test(`accepts "${value}" from the process env for every flag`, () => {
			const run = load(value);
			expect(run.output).not.toContain("invalid");
			expect(run.code).toBe(0);
			const loaded = JSON.parse(run.json) as Record<string, unknown>;
			for (const flag of FLAGS) {
				expect(loaded[flag.name]).toBe(value);
			}
		});
	}

	test('rejects "2" for every flag', () => {
		const run = load("2");
		expect(run.code).not.toBe(0);
		expect(run.output.match(NOT_IN_LIST)?.length).toBe(FLAGS.length);
		for (const flag of FLAGS) {
			expect(run.output).toContain(flag.name);
		}
	});
});
