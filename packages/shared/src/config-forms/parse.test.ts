import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
	applyConfigChanges,
	configValues,
	escapeJavaPropertyValue,
	joinLines,
	parseConfig,
	splitLines,
	unescapeJavaProperty,
} from "./parse";
import type { ConfigDialect } from "./types";

const FIXTURES: [string, ConfigDialect][] = [
	["java-26.properties", "java-properties"],
	["java-legacy.properties", "java-properties"],
	["bedrock.properties", "bedrock-properties"],
	["cs2-overrides.cfg", "source-cfg"],
	["tf2-server.cfg", "source-cfg"],
];

function fixture(name: string): string {
	return readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
}

/** Line endings as they come from different editors and systems. */
function variants(text: string): Record<string, string> {
	const body = text.endsWith("\n") ? text.slice(0, -1) : text;
	return {
		bom: `\uFEFF${text}`,
		cr: text.replaceAll("\n", "\r"),
		crlf: text.replaceAll("\n", "\r\n"),
		lf: text,
		mixed: body
			.split("\n")
			.map((line, index) => (index % 3 === 0 ? `${line}\r\n` : `${line}\n`))
			.join(""),
		"no final newline": body,
	};
}

/** Indexes of physical lines that differ between two texts with the same line count. */
function changedLines(before: string, after: string): number[] {
	const a = splitLines(before);
	const b = splitLines(after);
	expect(b.length).toBe(a.length);
	return a.flatMap((line, index) =>
		line.text === b[index]?.text && line.eol === b[index]?.eol ? [] : [index]
	);
}

function lineOf(text: string, index: number): string {
	return splitLines(text)[index]?.text ?? "";
}

describe("round trip", () => {
	for (const [name, dialect] of FIXTURES) {
		for (const [variant, text] of Object.entries(variants(fixture(name)))) {
			test(`${name} (${variant}) comes back byte for byte`, () => {
				expect(joinLines(splitLines(text))).toBe(text);
				expect(applyConfigChanges(text, dialect, {})).toBe(text);
				const parsed = parseConfig(text, dialect);
				expect(parsed.entries.length).toBeGreaterThan(5);
			});
		}
	}

	test("empty file stays empty", () => {
		expect(applyConfigChanges("", "java-properties", {})).toBe("");
		expect(parseConfig("", "source-cfg").entries).toEqual([]);
	});
});

describe("reading values", () => {
	test("Java escapes are decoded", () => {
		const values = configValues(
			parseConfig(fixture("java-legacy.properties"), "java-properties")
		);
		expect(values.get("motd")).toBe(
			"\u00A7aFriends \u00A7lonly\u00A7r : be nice"
		);
		expect(values.get("level-type")).toBe("minecraft:normal");
		expect(values.get("level-seed")).toBe("-4172144997902289642");
		expect(values.get("rcon.password")).toBe("8f2a6c1e9b");
		expect(values.get("pvp")).toBe("false");
	});

	test("Java separators, spaces and continued lines", () => {
		const text = [
			"a = 1",
			"b:2",
			"c 3",
			"  d\t=\t four ",
			"e=",
			"f",
			"motd=Hello \\",
			"    World",
			"! comment=1",
			"key\\=with\\:sep=v",
		].join("\n");
		const values = configValues(parseConfig(text, "java-properties"));
		expect(values.get("a")).toBe("1");
		expect(values.get("b")).toBe("2");
		expect(values.get("c")).toBe("3");
		expect(values.get("d")).toBe("four ");
		expect(values.get("e")).toBe("");
		expect(values.get("f")).toBe("");
		expect(values.get("motd")).toBe("Hello World");
		expect(values.get("key=with:sep")).toBe("v");
		expect(values.has("! comment")).toBe(false);
	});

	test("Bedrock keeps values as written and skips comments", () => {
		const parsed = parseConfig(
			fixture("bedrock.properties"),
			"bedrock-properties"
		);
		const values = configValues(parsed);
		expect(values.get("level-name")).toBe("Bedrock level");
		expect(values.get("server-name")).toBe("Dedicated Server");
		expect(values.get("level-seed")).toBe("");
		expect(values.has("server-ip")).toBe(false);
		expect(values.has("allow-player-joining")).toBe(false);
	});

	test("Source cfg: quotes, comments, commands and repeated keys", () => {
		const values = configValues(
			parseConfig(fixture("cs2-overrides.cfg"), "source-cfg")
		);
		expect(values.get("hostname")).toBe("Friday Night 5v5 | Alchemy");
		expect(values.get("sv_password")).toBe("");
		expect(values.get("rcon_password")).toBe("s3cret pass");
		expect(values.get("bot_quota")).toBe("0");
		expect(values.get("sv_downloadurl")).toBe(
			"http://maps.example.com/cs2//fast"
		);
		expect(values.get("mp_maxrounds")).toBe("30");
		expect(values.get("sv_customsetting")).toBe("42");
		// Two commands on one line and console commands are left alone.
		expect(values.has("tv_enable")).toBe(false);
		expect(values.has("exec")).toBe(false);
		const tf2 = configValues(
			parseConfig(fixture("tf2-server.cfg"), "source-cfg")
		);
		expect(tf2.has("log")).toBe(false);
		expect(tf2.has("writeid")).toBe(false);
		expect(tf2.get("sv_pure")).toBe("1");
	});
});

describe("writing changes", () => {
	test("one changed field changes one line, in every line ending style", () => {
		const cases: [string, ConfigDialect, string, string, string][] = [
			[
				"java-26.properties",
				"java-properties",
				"max-players",
				"8",
				"max-players=8",
			],
			[
				"bedrock.properties",
				"bedrock-properties",
				"difficulty",
				"hard",
				"difficulty=hard",
			],
			[
				"cs2-overrides.cfg",
				"source-cfg",
				"mp_freezetime",
				"10",
				"mp_freezetime 10",
			],
			["tf2-server.cfg", "source-cfg", "mp_timelimit", "45", "mp_timelimit 45"],
		];
		for (const [name, dialect, key, value, expected] of cases) {
			for (const text of Object.values(variants(fixture(name)))) {
				const after = applyConfigChanges(text, dialect, { [key]: value });
				const changed = changedLines(text, after);
				expect(changed.length).toBe(1);
				const index = changed[0] as number;
				expect(lineOf(after, index).replace("\uFEFF", "")).toBe(expected);
				expect(splitLines(after)[index]?.eol).toBe(
					splitLines(text)[index]?.eol
				);
				expect(configValues(parseConfig(after, dialect)).get(key)).toBe(value);
			}
		}
	});

	test("Java values are escaped like java.util.Properties", () => {
		const text = fixture("java-26.properties");
		const motd = "Hi: \u00A7a=x #1 \\o/";
		const after = applyConfigChanges(text, "java-properties", { motd });
		const changed = changedLines(text, after);
		expect(changed.length).toBe(1);
		expect(lineOf(after, changed[0] as number)).toBe(
			"motd=Hi\\: \\u00A7a\\=x \\#1 \\\\o/"
		);
		expect(
			configValues(parseConfig(after, "java-properties")).get("motd")
		).toBe(motd);
		expect(escapeJavaPropertyValue(" lead")).toBe("\\ lead");
		expect(unescapeJavaProperty(escapeJavaPropertyValue("a\tb\nc"))).toBe(
			"a\tb\nc"
		);
	});

	test("a continued Java line becomes one line", () => {
		const text = "a=1\nmotd=Hello \\\n    World\nb=2\n";
		const after = applyConfigChanges(text, "java-properties", { motd: "Hi" });
		expect(after).toBe("a=1\nmotd=Hi\nb=2\n");
	});

	test("spacing around the separator is kept", () => {
		const text = "  max-players = 10\n";
		expect(
			applyConfigChanges(text, "java-properties", { "max-players": "4" })
		).toBe("  max-players = 4\n");
		expect(
			applyConfigChanges("level-name = My World  \n", "bedrock-properties", {
				"level-name": "Other",
			})
		).toBe("level-name = Other  \n");
	});

	test("a missing Bedrock key switches its commented-out line back on", () => {
		const text = fixture("bedrock.properties");
		const after = applyConfigChanges(text, "bedrock-properties", {
			"allow-player-joining": "false",
		});
		const changed = changedLines(text, after);
		expect(changed.length).toBe(1);
		expect(lineOf(text, changed[0] as number)).toBe(
			"# allow-player-joining=true"
		);
		expect(lineOf(after, changed[0] as number)).toBe(
			"allow-player-joining=false"
		);
	});

	test("descriptive comments that mention a key are not switched on", () => {
		const text = "# force-gamemode=false (or not set)\nmax-players=10\n";
		const after = applyConfigChanges(text, "bedrock-properties", {
			"force-gamemode": "true",
		});
		expect(after).toBe(`${text}force-gamemode=true\n`);
	});

	test("a missing key is added at the end, keeping the final newline style", () => {
		expect(
			applyConfigChanges("a=1\r\nb=2\r\n", "java-properties", { c: "x y" })
		).toBe("a=1\r\nb=2\r\nc=x y\r\n");
		expect(applyConfigChanges("a=1\nb=2", "java-properties", { c: "3" })).toBe(
			"a=1\nb=2\nc=3"
		);
		expect(
			applyConfigChanges("", "source-cfg", { hostname: "My server" })
		).toBe('hostname "My server"\n');
		expect(
			applyConfigChanges("sv_cheats 0\n", "source-cfg", { mp_maxrounds: "5" })
		).toBe("sv_cheats 0\nmp_maxrounds 5\n");
	});

	test("a key set twice changes only the last one", () => {
		const text = fixture("cs2-overrides.cfg");
		const after = applyConfigChanges(text, "source-cfg", {
			mp_maxrounds: "16",
		});
		const changed = changedLines(text, after);
		expect(changed.length).toBe(1);
		expect(lineOf(after, changed[0] as number)).toBe("mp_maxrounds 16");
		expect(after).toContain("mp_maxrounds 24\n");
	});

	test("cfg quoting and trailing comments", () => {
		const text = fixture("cs2-overrides.cfg");
		const after = applyConfigChanges(text, "source-cfg", {
			bot_quota: "two bots",
			hostname: "New name",
			sv_password: "letmein",
		});
		expect(after).toContain('hostname "New name"\n');
		expect(after).toContain('sv_password "letmein"          // open server\n');
		expect(after).toContain('\tbot_quota "two bots"\n');
		const plain = applyConfigChanges(text, "source-cfg", {
			bot_quota_mode: "match",
		});
		expect(plain).toContain('bot_quota_mode "match"\n');
		const empty = applyConfigChanges(text, "source-cfg", { mp_autokick: "" });
		expect(empty).toContain('mp_autokick ""\n');
	});

	test("several changes at once each touch their own line", () => {
		const text = fixture("java-legacy.properties");
		const after = applyConfigChanges(
			text,
			"java-properties",
			new Map([
				["pvp", "true"],
				["difficulty", "easy"],
				["view-distance", "16"],
			])
		);
		expect(changedLines(text, after).length).toBe(3);
	});
});
