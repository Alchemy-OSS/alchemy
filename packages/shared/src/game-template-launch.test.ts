/**
 * The launch line of a game template of kind steam: the rules on what a
 * template may write in it, and the line the runner gets with the
 * customer's values filled in.
 */
import { describe, expect, test } from "bun:test";

import {
	problemsText,
	type Raw,
	steam,
	withLaunch,
	withRuntime,
} from "./game-template-fixtures.test-helper";
import { composeLaunchLine } from "./game-template-launch";
import { LAUNCH_ARGS_ENV, STEAM_RUNNER_ENV } from "./game-template-runner";
import { GameTemplateSchema } from "./game-template-schema";
import { compileTemplate, templateProblems } from "./game-templates";
import {
	composedEnvKeys,
	GameDefinitionSchema,
	isLaunchArgValue,
} from "./games";
import { LaunchArgumentError, resolveGameEnv } from "./games-env";

/** The value check of the control plane; a refusal names the variable. */
const GUARD = {
	isValue: isLaunchArgValue,
	refuse: (key: string): never => {
		throw new Error(`refused ${key}`);
	},
};

describe("rule: the launch line", () => {
	const BAD_CHARACTERS = [
		" ",
		"\t",
		"\n",
		";",
		"&",
		"|",
		"<",
		">",
		"$",
		"`",
		"\\",
		'"',
		"'",
		"(",
		")",
		"*",
		"?",
		"[",
		"]",
		"{",
		"}",
		"~",
		"#",
		"!",
	];

	test("a shell metacharacter in the fixed part fails", () => {
		for (const character of BAD_CHARACTERS) {
			const raw = withLaunch([
				"./server.x86_64",
				`-name=a${character}b`,
				"{{MAX_PLAYERS}}",
				"{{PASSWORD}}",
			]);
			expect(templateProblems(raw)).not.toEqual([]);
		}
	});
	test("shell constructs fail", () => {
		const lines = [
			["./server.x86_64", "$(id)"],
			["./server.x86_64", "`id`"],
			// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax, on purpose
			["./server.x86_64", "${HOME}"],
			["./server.x86_64", "a;b"],
			["./server.x86_64", "&&", "id"],
			["./server.x86_64", "|", "sh"],
			["./server.x86_64", ">", "/data/x"],
			["./server.x86_64 -batchmode"],
			["./server.x86_64", "-name=My Server"],
		];
		for (const line of lines) {
			const raw = withLaunch([...line, "{{MAX_PLAYERS}}", "{{PASSWORD}}"]);
			expect(problemsText(raw)).toContain("not allowed");
		}
	});
	test("the program must be inside the data folder", () => {
		const programs = [
			"/bin/sh",
			"sh",
			"bash",
			"../server",
			"./../server",
			"./.hidden/server",
			"./bin/../../server",
			"{{PASSWORD}}",
			"./{{PASSWORD}}",
			"-batchmode",
			"./",
		];
		for (const program of programs) {
			const raw = withLaunch([program, "{{MAX_PLAYERS}}", "{{PASSWORD}}"]);
			expect(problemsText(raw)).toContain("launch argument 1");
		}
		for (const program of [
			"./srcds_run",
			"./bin64/server_x64",
			"./Server.x86_64",
		]) {
			const raw = withLaunch([program, "{{MAX_PLAYERS}}", "{{PASSWORD}}"]);
			expect(templateProblems(raw)).toEqual([]);
		}
	});
	test("a placeholder must be a port, a built-in or a variable", () => {
		const unknown = withLaunch([
			"./server.x86_64",
			"{{NOPE}}",
			"{{MAX_PLAYERS}}",
			"{{PASSWORD}}",
		]);
		expect(problemsText(unknown)).toContain("{{NOPE}} is not a variable");
		const port = withLaunch([
			"./server.x86_64",
			"{{PORT_rcon}}",
			"{{MAX_PLAYERS}}",
			"{{PASSWORD}}",
		]);
		expect(problemsText(port)).toContain('no port is named "rcon"');
		const builtIn = withLaunch([
			"./server.x86_64",
			"-Xmx{{HEAP_MB}}m",
			"-mem={{MEMORY_MB}}",
			"{{MAX_PLAYERS}}",
			"{{PASSWORD}}",
		]);
		expect(templateProblems(builtIn)).toEqual([]);
	});
	test("a variable that the launch line does not use fails", () => {
		const raw = withLaunch(["./server.x86_64", "{{MAX_PLAYERS}}"]);
		expect(problemsText(raw)).toContain("PASSWORD is not used");
	});
	test("a default or an option that is not one plain word fails", () => {
		const base = steam();
		const [maxPlayers, password] = base.variables as Raw[];
		for (const value of ["two words", "a;b", "-x", "$(id)", "a\tb"]) {
			const raw = {
				...base,
				variables: [maxPlayers, { ...password, default: value }],
			};
			expect(templateProblems(raw)).not.toEqual([]);
		}
		const options = {
			...base,
			variables: [
				maxPlayers,
				{ ...password, default: "a", options: ["a", "b c"], type: "enum" },
			],
		};
		expect(problemsText(options)).toContain("does not fit a launch argument");
		const mapped = {
			...base,
			variables: [
				maxPlayers,
				{
					...password,
					default: "false",
					envValues: { false: "0", true: "1 2" },
					type: "boolean",
				},
			],
		};
		expect(problemsText(mapped)).toContain("does not fit a launch argument");
	});
	test("a variable cannot take the name of a built-in placeholder", () => {
		const base = steam();
		const [maxPlayers, password] = base.variables as Raw[];
		for (const key of ["PORT_game", "MEMORY_MB", "HEAP_MB"]) {
			const raw = {
				...withRuntime(base, {
					launch: ["./server.x86_64", "{{MAX_PLAYERS}}", `{{${key}}}`],
				}),
				variables: [maxPlayers, { ...password, key }],
			};
			expect(problemsText(raw)).toContain("built-in placeholder");
		}
	});
	test("too many or too long arguments fail", () => {
		const many = Array.from({ length: 70 }, () => "-x");
		expect(
			templateProblems(
				withLaunch([
					"./server.x86_64",
					...many,
					"{{MAX_PLAYERS}}",
					"{{PASSWORD}}",
				])
			)
		).not.toEqual([]);
		expect(
			templateProblems(
				withLaunch([
					"./server.x86_64",
					"a".repeat(300),
					"{{MAX_PLAYERS}}",
					"{{PASSWORD}}",
				])
			)
		).not.toEqual([]);
	});
});

describe("the launch line the runner gets", () => {
	const game = () => compileTemplate(GameTemplateSchema.parse(steam()));
	const lineOf = (overrides: Record<string, string>) =>
		String(
			resolveGameEnv(game(), overrides, { memoryMb: 4096 })[LAUNCH_ARGS_ENV]
		).split("\n");

	test("one argument per line, ports and variables filled in", () => {
		expect(lineOf({ PASSWORD: "secret1" })).toEqual([
			"./server.x86_64",
			"-batchmode",
			"-port=27015",
			"-queryport",
			"27016",
			"-maxplayers=8",
			"+password",
			"secret1",
		]);
	});
	test("no variable is an env of its own", () => {
		const env = resolveGameEnv(
			game(),
			{ MAX_PLAYERS: "12", PASSWORD: "secret1" },
			{ memoryMb: 4096 }
		);
		expect(Object.keys(env).sort()).toEqual(
			[
				STEAM_RUNNER_ENV.appId,
				STEAM_RUNNER_ENV.platform,
				LAUNCH_ARGS_ENV,
			].sort()
		);
		expect(env[LAUNCH_ARGS_ENV]).toContain("-maxplayers=12");
		expect(composedEnvKeys(game())).toEqual([LAUNCH_ARGS_ENV]);
	});
	test("an empty value drops its argument, and the flag before a bare one", () => {
		expect(lineOf({})).toEqual([
			"./server.x86_64",
			"-batchmode",
			"-port=27015",
			"-queryport",
			"27016",
			"-maxplayers=8",
		]);
		expect(
			composeLaunchLine(
				["./a", "-keep", "-name={{NAME}}", "+pw", "{{PW}}", "{{MAP}}", "-end"],
				new Map([
					["MAP", ""],
					["NAME", ""],
					["PW", ""],
				]),
				GUARD
			)
		).toEqual(["./a", "-keep", "-end"]);
		// A flag is only dropped with the bare value right after it.
		expect(
			composeLaunchLine(
				["./a", "+pw", "-x=1", "{{PW}}", "+map", "{{MAP}}"],
				new Map([
					["MAP", "de_dust2"],
					["PW", ""],
				]),
				GUARD
			)
		).toEqual(["./a", "+pw", "-x=1", "+map", "de_dust2"]);
	});
	test("a value that is not one plain word is refused, and never shown", () => {
		const values = [
			"two words",
			"line\nbreak",
			"tab\there",
			"a;id",
			"$(id)",
			"`id`",
			"a|b",
			"a&b",
			"a>b",
			'a"b',
			"a'b",
			"a\\b",
			"-flag",
			"+flag",
			"a*",
			"{{PORT_game}}",
			"x".repeat(200),
		];
		for (const value of values) {
			let caught: unknown = null;
			try {
				resolveGameEnv(game(), { PASSWORD: value }, { memoryMb: 4096 });
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(LaunchArgumentError);
			const refusal = caught as LaunchArgumentError;
			expect(refusal.key).toBe("PASSWORD");
			expect(refusal.message).not.toContain(value);
		}
	});
	test("a value cannot add an argument or a line", () => {
		for (const value of ["abc", "a.b:c@d,e=f/g%h^i+j-k", "0"]) {
			const line = lineOf({ PASSWORD: value });
			expect(line).toHaveLength(8);
			expect(line[7]).toBe(value);
		}
	});
	test("a generated secret is filled in before the line is built", () => {
		const raw = steam();
		const [maxPlayers, password] = raw.variables as Raw[];
		const withGenerated = compileTemplate(
			GameTemplateSchema.parse({
				...raw,
				variables: [maxPlayers, { ...password, generate: "random32" }],
			})
		);
		const env = resolveGameEnv(
			withGenerated,
			{},
			{ fillGenerated: () => "generated_secret", memoryMb: 4096 }
		);
		expect(String(env[LAUNCH_ARGS_ENV]).split("\n").slice(-2)).toEqual([
			"+password",
			"generated_secret",
		]);
	});
	test("the definition schema refuses a bad launch line too", () => {
		const good = game();
		expect(GameDefinitionSchema.safeParse(good).success).toBe(true);
		for (const launchArgs of [
			["/bin/sh", "{{MAX_PLAYERS}}", "{{PASSWORD}}"],
			["./a", "b c", "{{MAX_PLAYERS}}", "{{PASSWORD}}"],
			["./a", "{{MAX_PLAYERS}}"],
		]) {
			expect(
				GameDefinitionSchema.safeParse({ ...good, launchArgs }).success
			).toBe(false);
		}
		expect(
			GameDefinitionSchema.safeParse({
				...good,
				env: { ...good.env, [LAUNCH_ARGS_ENV]: "./x" },
			}).success
		).toBe(false);
	});
});
