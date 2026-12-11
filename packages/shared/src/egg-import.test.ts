/**
 * Egg importer: what it maps, what it refuses, and the stop, started text
 * and config files. The eggs are small ones written for these tests (see
 * `./egg-fixtures.test-helper`); no real egg is copied into the repo.
 */
import { describe, expect, test } from "bun:test";

import {
	baseVariables,
	draftRuntime,
	draftVariables,
	EGG_DESCRIPTION,
	egg,
	eggWithVariable,
	FINISHING_FIELDS,
	imported,
	notes,
	type Raw,
	refused,
	STANDARD_SCRIPT,
	TEST_SOURCE,
	VARIABLE_DESCRIPTION,
	variable,
	withScript,
} from "./egg-fixtures.test-helper";
import { importEgg } from "./egg-import";
import { templateProblems } from "./game-templates";

/** The draft of `raw` with the source and the fields a person adds. */
function finished(raw: unknown): Raw {
	const result = importEgg(raw, { id: "test-game", source: TEST_SOURCE });
	if (!result.ok) {
		throw new Error("refused");
	}
	return { ...result.draft, ...FINISHING_FIELDS };
}

describe("what the importer maps", () => {
	test("app id, start line, variables, started text and stop", () => {
		const { draft } = imported(egg());
		expect(draft.id).toBe("test-game");
		expect(draft.name).toBe("Test Game");
		expect(draft.tier).toBe("community");
		expect(draft).not.toHaveProperty("beta");
		expect(draft.runtime).toEqual({
			appId: 123_456,
			kind: "steam",
			launch: [
				"./server.x86_64",
				"-batchmode",
				"-port",
				"{{PORT_game}}",
				"-ip",
				"0.0.0.0",
				"-mem={{MEMORY_MB}}",
				"-maxplayers",
				"{{MAX_PLAYERS}}",
				"-name",
				"{{SERVER_NAME}}",
				"+password",
				"{{SERVER_PASSWORD}}",
			],
		});
		expect(draft.startedPattern).toBe(String.raw`Server is ready \(v1\.0\)`);
		expect(draft.stop).toEqual({ command: "quit" });
		expect(draft.consoleInput).toBe(true);
		expect(draft.variables).toEqual([
			{
				default: "8",
				integer: true,
				key: "MAX_PLAYERS",
				label: "max players",
				max: 64,
				min: 1,
				type: "number",
			},
			{
				default: "Server",
				key: "SERVER_NAME",
				label: "server name",
				pattern: "^.{0,40}$",
				patternMessage: "Use 0 to 40 characters",
				type: "string",
			},
			{
				default: "",
				key: "SERVER_PASSWORD",
				label: "server password",
				pattern: "^[A-Za-z0-9_-]{0,32}$",
				patternMessage: "Use 0 to 32 letters or digits",
				type: "secret",
			},
		]);
	});

	test("the draft holds no script and none of the egg's prose", () => {
		const text = JSON.stringify(imported(egg()));
		for (const part of [
			"steamcmd.sh",
			"curl",
			"/mnt/server",
			"#!/bin/bash",
			EGG_DESCRIPTION,
			VARIABLE_DESCRIPTION,
			"example/steamcmd",
			"example/installers",
		]) {
			expect(text).not.toContain(part);
		}
		expect(imported(egg()).draft.description).toBeUndefined();
		expect(notes(egg())).toContain("description: write it in our own words");
	});

	test("installer variables are skipped, unused ones are named and left out", () => {
		const keys = draftVariables(egg()).map((entry) => entry.key);
		expect(keys).toEqual(["MAX_PLAYERS", "SERVER_NAME", "SERVER_PASSWORD"]);
		expect(notes(egg())).toContain("LD_LIBRARY_PATH");
		expect(notes(egg())).toContain("runtime.env");
		expect(notes(egg())).not.toContain("AUTO_UPDATE");
	});

	test("the source block is taken from the options", () => {
		const result = importEgg(egg(), { id: "test-game", source: TEST_SOURCE });
		expect(result.ok && result.draft.source).toEqual({
			kind: "import",
			...TEST_SOURCE,
		});
		expect(notes(egg())).toContain("source: missing");
	});

	test("a finished draft passes the template checks, the bare draft does not", () => {
		const result = importEgg(egg(), { id: "test-game", source: TEST_SOURCE });
		expect(result.ok && templateProblems(result.draft)).not.toEqual([]);
		expect(templateProblems(finished(egg()))).toEqual([]);
	});

	test("a beta branch of the egg is named, not installed silently", () => {
		const raw = egg({
			variables: [...baseVariables(), variable("SRCDS_BETAID", "beta1", "")],
		});
		expect(notes(raw)).toContain('beta branch "beta1"');
		expect(draftRuntime(raw)).not.toHaveProperty("beta");
	});
});

describe("a value of the egg that would inject a launch argument", () => {
	test("a default that is not one plain word is named and the template refuses it", () => {
		for (const value of ["two words", "a;id", "-flag", "$(id)", "x\ty"]) {
			const raw = eggWithVariable(
				"./server.x86_64 -name {{NAME}}",
				variable("NAME", value, "required|string")
			);
			expect(notes(raw)).toContain("NAME: the default is not one plain word");
			// The value itself is never repeated in the list: it may be a password.
			expect(notes(raw)).not.toContain(value);
			// A control character already fails the schema, the rest the launch rule.
			expect(templateProblems(finished(raw))).not.toEqual([]);
		}
		const spaced = eggWithVariable(
			"./server.x86_64 -name {{NAME}}",
			variable("NAME", "two words", "required|string")
		);
		expect(templateProblems(finished(spaced)).join("\n")).toContain(
			"does not fit a launch argument"
		);
	});

	test("a choice that is not one plain word is named and the template refuses it", () => {
		const raw = eggWithVariable(
			"./server.x86_64 -mode {{MODE}}",
			variable("MODE", "easy", "required|string|in:easy,very hard")
		);
		expect(notes(raw)).toContain(
			"MODE: 1 of its choices are not one plain word"
		);
		expect(templateProblems(finished(raw)).join("\n")).toContain(
			"does not fit a launch argument"
		);
	});

	test("plain values get no such note", () => {
		expect(notes(egg())).not.toContain("not one plain word");
	});
});

describe("what the importer refuses", () => {
	test("a file that is not a PTDL_v2 egg", () => {
		expect(refused({ hello: "world" })).toContain("not an egg");
		expect(refused(null)).toContain("not an egg");
		expect(refused("PTDL_v2")).toContain("not an egg");
		expect(refused([egg()])).toContain("not an egg");
		expect(refused(egg({ meta: { version: "PLCN_v1" } }))).toContain(
			"PLCN_v1 is not supported"
		);
	});

	test("an egg whose fields have the wrong JSON types", () => {
		const broken: Raw[] = [
			egg({ variables: "MAX_PLAYERS" }),
			egg({ variables: [{ default_value: "8" }] }),
			egg({ variables: [{ ...variable("X", "1", ""), default_value: {} }] }),
			egg({ startup: 42 }),
			egg({ startup: ["./server"] }),
			egg({ name: "" }),
			egg({ config: "quit" }),
			egg({ config: { ...(egg().config as Raw), stop: 3 } }),
			egg({ scripts: { installation: { script: 7 } } }),
			egg({ scripts: null }),
			egg({ meta: { version: 2 } }),
			egg({ docker_images: ["example/steamcmd:debian"] }),
		];
		for (const raw of broken) {
			expect(refused(raw)).toContain("not an egg");
		}
	});

	test("an install script with a step outside the standard pattern", () => {
		const extras = [
			"rm -rf /mnt/server/cfg",
			"curl -sSL https://example.com/setup.sh | bash",
			"wget https://example.com/mod.zip",
			"apt -y install dos2unix",
			"ln -s ../steamcmd/linux64/steamclient.so plugins/steamclient.so",
			"chmod +x /mnt/server/server.x86_64",
			'echo "$(id)"',
			"echo `id`",
			"mkdir -p /mnt/server/../etc",
			"mkdir -p /etc/cron.d",
			"cd /",
			"export HOME=/root",
			"curl -sSL -o steamcmd.tar.gz https://example.com/steamcmd_linux.tar.gz",
		];
		for (const extra of extras) {
			const reasons = refused(withScript(`${STANDARD_SCRIPT}\n${extra}`));
			expect(reasons).toContain("outside the standard SteamCMD pattern");
			expect(reasons).toContain("script lines 12");
			// The reason names the line number, never the text of the script.
			expect(reasons).not.toContain(extra);
		}
	});

	test("an install script without exactly one install line", () => {
		const install = STANDARD_SCRIPT.split("\n").find((line) =>
			line.startsWith("./steamcmd.sh")
		);
		const without = STANDARD_SCRIPT.split("\n")
			.filter((line) => !line.startsWith("./steamcmd.sh"))
			.join("\n");
		expect(refused(withScript(without))).toContain("0 standard SteamCMD");
		expect(refused(withScript(`${STANDARD_SCRIPT}\n${install}`))).toContain(
			"2 standard SteamCMD"
		);
		expect(refused(withScript(""))).toContain("0 standard SteamCMD");
		// An install line with something added is not the install line.
		const changed = STANDARD_SCRIPT.replace(
			"validate +quit",
			"validate +runscript /tmp/x +quit"
		);
		expect(refused(withScript(changed))).toContain("0 standard SteamCMD");
	});

	test("an egg that names no app id", () => {
		const variables = baseVariables().filter(
			(entry) => entry.env_variable !== "SRCDS_APPID"
		);
		expect(refused(egg({ variables }))).toContain("no Steam app id");
		// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
		const literal = STANDARD_SCRIPT.replace("${SRCDS_APPID}", "654321");
		expect(draftRuntime({ ...withScript(literal), variables }).appId).toBe(
			654_321
		);
	});

	test("a Windows build, a Wine image or a Steam account", () => {
		const base = baseVariables();
		expect(
			refused(
				egg({
					variables: [...base, variable("WINDOWS_INSTALL", "1", "boolean")],
				})
			)
		).toContain("Windows build");
		expect(
			refused(egg({ docker_images: { wine: "example/yolks:wine_latest" } }))
		).toContain("Wine or Proton");
		expect(
			refused(egg({ docker_images: { proton: "example/steamcmd:proton" } }))
		).toContain("Wine or Proton");
		expect(
			refused(
				egg({ variables: [...base, variable("STEAM_USER", "bob", "string")] })
			)
		).toContain("only anonymous");
	});
});

describe("stop, started text and config files", () => {
	const withConfig = (config: Raw): Raw =>
		egg({ config: { ...(egg().config as Raw), ...config } });

	test("Ctrl+C in its spellings becomes SIGINT", () => {
		for (const stop of ["^C", "^c", "^^C", "^SIGINT"]) {
			const { draft } = imported(withConfig({ stop }));
			expect(draft.stop).toEqual({ signal: "INT" });
			expect(draft.consoleInput).toBe(false);
		}
	});

	test("another signal is not guessed", () => {
		for (const stop of ["^X", "^SIGKILL", ""]) {
			const result = imported(withConfig({ stop }));
			expect(result.draft.stop).toEqual({ signal: "TERM" });
			expect(result.checkByHand.join("\n")).toContain("was not mapped");
		}
		expect(imported(withConfig({ stop: "^SIGTERM" })).draft.stop).toEqual({
			signal: "TERM",
		});
	});

	test("the started text is taken as plain text, also from a list", () => {
		const list = withConfig({
			startup: '{"done": ["Ready.", "Listening (ok)"]}',
		});
		expect(imported(list).draft.startedPattern).toBe(
			String.raw`Ready\.|Listening \(ok\)`
		);
		const regex = withConfig({ startup: '{"done": "regex:^Done \\\\d+$"}' });
		expect(imported(regex).draft.startedPattern).toBe(String.raw`^Done \d+$`);
		expect(notes(regex)).toContain("is a regex");
		const none = withConfig({ startup: "{}" });
		expect(imported(none).draft.startedPattern).toBeUndefined();
		expect(notes(none)).toContain("write startedPattern by hand");
		expect(imported(withConfig({ startup: "not json" })).ok).toBe(true);
	});

	test("config files: names only, never the find and replace rules", () => {
		const files = JSON.stringify({
			"../outside.cfg": { find: {}, parser: "file" },
			"cfg/server.properties": {
				find: { "server-port": "{{server.build.default.port}}" },
				parser: "properties",
			},
		});
		const result = imported(withConfig({ files }));
		expect(result.draft.configFiles).toEqual([
			{ label: "server.properties", path: "cfg/server.properties" },
		]);
		expect(JSON.stringify(result.draft)).not.toContain("server-port");
		expect(result.checkByHand.join("\n")).toContain("are not imported");
		expect(result.checkByHand.join("\n")).toContain(
			"not a plain relative path"
		);
	});
});
