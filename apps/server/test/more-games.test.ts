/**
 * More games (no database): runtime config of the eight new games,
 * variable rules, generated secrets, slug prefixes, player list files by
 * family, wake-on-connect and console rules, and what a client from before
 * the batch may see.
 */
import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	fillGeneratedSecrets,
	generateSecretValue,
	validateVariables,
} from "@alchemy/db/variables";
import type { ClientCapability } from "@alchemy/shared/api";
import { GAME_SLUG_PREFIX } from "@alchemy/shared/domains";
import {
	composedEnvKeys,
	GAME_LIST,
	GAMES,
	type GameId,
	generatedVariableKeys,
	heapMemoryMb,
	isCoreGameId,
	isLaunchArgValue,
	isLegacyGameId,
	LaunchArgumentError,
	launchSafeSecret,
} from "@alchemy/shared/games";
import { gameMemoryMb, PLANS, type PlanId } from "@alchemy/shared/plans";
import { GameRuntimeConfigSchema } from "@alchemy/shared/protocol";

import {
	ALL_CLIENT_CAPABILITIES,
	runWithClientCapabilities,
} from "../src/lib/client-capabilities";
import { ApiHttpError } from "../src/lib/errors";
import {
	assertConsoleInput,
	assertServerVisible,
	gamesForClient,
	serverVisibleToClient,
	supportsWakeOnConnect,
	takesConsoleCommands,
	wakeUnsupported,
} from "../src/lib/game-rules";
import { parsePlayerList } from "../src/lib/player-lists";
import {
	AgentFeatureMissingError,
	buildRuntimeConfig,
	generatedSecretFallback,
} from "../src/lib/runtime-config";
import { generateSlug } from "../src/lib/slug";
import { assertStepsFitGame } from "../src/routes/schedules";
import { maxPlayersFor, toAssignment } from "../src/routes/waker";
import { crashSecretValues } from "../src/services/crash-incidents";
import { unsupportedReason } from "../src/services/mods";

const SECRET = "s".repeat(32);
const SERVER_ID = "507f1f77bcf86cd799439011";
const AGENT_FEATURES = ["stop-timeout", "extra-mounts"];
// The eight games of the more-games batch. Game templates are in the
// registry too; they have their own file, test/game-templates.test.ts.
const NEW_GAMES = GAME_LIST.filter(
	(game) => isCoreGameId(game.id) && !isLegacyGameId(game.id)
);
const GENERIC_GAMES = GAME_LIST.filter(
	(game) => isCoreGameId(game.id) && game.family === "generic"
);

/** The plan the definition recommends (it fits the game). */
const planOf = (gameId: GameId): PlanId => GAMES[gameId].recommendedPlan;

const serverOf = (
	gameId: GameId,
	variables: Record<string, string> = {},
	extra: Record<string, unknown> = {}
) => ({
	_id: { toString: () => SERVER_ID },
	desiredState: "running" as const,
	gameId,
	localPort: null,
	planId: planOf(gameId),
	variables: new Map(Object.entries(variables)),
	...extra,
});

/** The config a real agent of this build gets, with the stored variables of a new server. */
const configOf = (gameId: GameId, overrides: Record<string, string> = {}) => {
	const stored = fillGeneratedSecrets(GAMES[gameId], overrides).variables;
	return buildRuntimeConfig(serverOf(gameId, stored), {
		features: AGENT_FEATURES,
		secret: SECRET,
	});
};

describe("runtime config of the new games", () => {
	test("the batch added exactly these eight games", () => {
		expect<string[]>(NEW_GAMES.map((game) => game.id).sort()).toEqual(
			[
				"gmod",
				"l4d2",
				"palworld",
				"project-zomboid",
				"rust",
				"satisfactory",
				"terraria",
				"valheim",
			].sort()
		);
	});

	test("every new game builds a config the agent schema accepts", () => {
		for (const game of NEW_GAMES) {
			const config = configOf(game.id);
			expect(GameRuntimeConfigSchema.parse(config)).toEqual(config);
			expect(config.gameId).toBe(game.id);
			expect(config.image).toBe(game.image);
			expect(config.image).toContain("@sha256:");
			expect(config.dataMountPath).toBe(game.dataMountPath);
			expect(config.fileOwner).toBe(game.fileOwner);
			expect(config.stopCommand).toBe(game.stopCommand);
			expect(config.memoryLimitMb).toBe(gameMemoryMb(PLANS[planOf(game.id)]));
			// Static env of the definition arrives as it is (templates aside).
			for (const [key, value] of Object.entries(game.env)) {
				if (!(value.includes("{{") || composedEnvKeys(game).includes(key))) {
					expect(config.env[key]).toBe(value);
				}
			}
			// No template is left for the image to see.
			for (const value of Object.values(config.env)) {
				expect(value).not.toContain("{{");
			}
		}
	});

	test("generated secrets are present for every generate variable", () => {
		const expected: Record<string, string[]> = {
			gmod: ["RCON_PASSWORD"],
			l4d2: ["RCON_PASSWORD"],
			palworld: ["ADMIN_PASSWORD"],
			"project-zomboid": ["ADMINPASSWORD", "RCONPASSWORD"],
			rust: ["RUST_RCON_PASSWORD"],
			satisfactory: ["SERVERADMINPASSWORD"],
			terraria: [],
			valheim: ["SERVER_PASS"],
		};
		for (const game of NEW_GAMES) {
			expect(generatedVariableKeys(game).sort()).toEqual(
				(expected[game.id] ?? []).sort()
			);
			const { generated, variables } = fillGeneratedSecrets(game, {});
			expect(generated.sort()).toEqual((expected[game.id] ?? []).sort());
			const config = buildRuntimeConfig(serverOf(game.id, variables), {
				features: AGENT_FEATURES,
				secret: SECRET,
			});
			for (const key of generated) {
				const value = variables[key] as string;
				expect(value).toHaveLength(32);
				expect(value.startsWith("-")).toBe(false);
				// The stored value passes the game's own rules (pattern, length).
				expect(validateVariables(game, { [key]: value })).toEqual([]);
				const variable = game.variables.find((v) => v.key === key);
				if (variable?.launchArg) {
					expect(config.env[variable.launchArg.env]).toContain(
						`${variable.launchArg.flag} ${value}`
					);
					expect(config.env[key]).toBeUndefined();
				} else {
					expect(config.env[key]).toBe(value);
				}
			}
		}
	});

	test("a server without stored secrets gets the per-server fallback, never empty", () => {
		for (const game of NEW_GAMES) {
			const config = buildRuntimeConfig(serverOf(game.id), {
				features: AGENT_FEATURES,
				secret: SECRET,
			});
			for (const key of generatedVariableKeys(game)) {
				const fallback = launchSafeSecret(
					generatedSecretFallback(SECRET, SERVER_ID, key)
				);
				expect(fallback).toHaveLength(32);
				const variable = game.variables.find((v) => v.key === key);
				if (variable?.launchArg) {
					expect(config.env[variable.launchArg.env]).toContain(
						`${variable.launchArg.flag} ${fallback}`
					);
				} else {
					expect(config.env[key]).toBe(fallback);
				}
			}
		}
	});

	test("Garry's Mod composes ARGS from its variables, in order, after nothing static", () => {
		const config = configOf("gmod", {
			RCON_PASSWORD: "Rcon_pass-1",
			REGION: "3",
			SERVER_PASSWORD: "join.me",
			WORKSHOP_COLLECTION: "123456789",
		});
		expect(config.env.ARGS).toBe(
			"+rcon_password Rcon_pass-1 +sv_password join.me +sv_region 3 +host_workshop_collection 123456789"
		);
		// The composed variables are not env of their own.
		for (const key of [
			"RCON_PASSWORD",
			"SERVER_PASSWORD",
			"REGION",
			"WORKSHOP_COLLECTION",
		]) {
			expect(config.env[key]).toBeUndefined();
		}
		expect(config.env.PRODUCTION).toBe("1");
		expect(config.env.AUTOUPDATE).toBe("0");
		expect(config.env.PORT).toBe("27015");
		expect(composedEnvKeys(GAMES.gmod)).toEqual(["ARGS"]);

		// Defaults: the generated RCON password and the default region only.
		const plain = configOf("gmod");
		const parts = (plain.env.ARGS ?? "").split(" ");
		expect(parts[0]).toBe("+rcon_password");
		expect(isLaunchArgValue(parts[1] ?? "")).toBe(true);
		expect(plain.env.ARGS).toContain("+sv_region 255");
		expect(plain.env.ARGS).not.toContain("+sv_password");
		expect(plain.env.ARGS).not.toContain("+host_workshop_collection");
	});

	test("a stored value that cannot be a launch argument fails the config, without the value in the message", () => {
		for (const bad of ["two words", "-flag", "+exec", 'a"b', "a;b", "$(id)"]) {
			let thrown: unknown;
			try {
				buildRuntimeConfig(serverOf("gmod", { SERVER_PASSWORD: bad }), {
					features: AGENT_FEATURES,
					secret: SECRET,
				});
			} catch (error) {
				thrown = error;
			}
			expect(thrown).toBeInstanceOf(LaunchArgumentError);
			expect((thrown as Error).message).toContain("SERVER_PASSWORD");
			expect((thrown as Error).message).not.toContain(bad);
		}
	});

	test("Project Zomboid gets 75 percent of the game memory as MEMORY", () => {
		const config = configOf("project-zomboid");
		const memoryMb = gameMemoryMb(PLANS[planOf("project-zomboid")]);
		expect(config.env.MEMORY).toBe(`${heapMemoryMb(memoryMb)}m`);
		expect(config.env.MEMORY).toBe(`${Math.floor(memoryMb * 0.75)}m`);
		expect(config.memoryLimitMb).toBe(memoryMb);
	});

	test("the stop grace is sent for the games that save on SIGTERM only", () => {
		for (const id of [
			"rust",
			"valheim",
			"palworld",
			"satisfactory",
			"project-zomboid",
		] as const) {
			const config = configOf(id);
			expect(config.stopTimeoutSeconds).toBe(120);
			expect(config.stopCommand).toBe("");
		}
		for (const id of ["gmod", "l4d2", "terraria"] as const) {
			expect("stopTimeoutSeconds" in configOf(id)).toBe(false);
		}
		expect(configOf("terraria").stopCommand).toBe("exit");
	});

	test("extra mounts: Garry's Mod only, and only for an agent that applies them", () => {
		expect(configOf("gmod").extraMounts).toEqual([
			{
				source: "garrysmod/data",
				target: "/home/gmod/server/garrysmod/data",
			},
		]);
		for (const game of NEW_GAMES.filter((g) => g.id !== "gmod")) {
			expect("extraMounts" in configOf(game.id)).toBe(false);
		}
		const stored = fillGeneratedSecrets(GAMES.gmod, {}).variables;
		// An agent from before the batch would ignore the mount: refused.
		expect(() =>
			buildRuntimeConfig(serverOf("gmod", stored), {
				features: ["players", "sftp"],
				secret: SECRET,
			})
		).toThrow(AgentFeatureMissingError);
		try {
			buildRuntimeConfig(serverOf("gmod", stored), {
				features: [],
				secret: SECRET,
			});
		} catch (error) {
			expect((error as AgentFeatureMissingError).feature).toBe("extra-mounts");
			expect((error as Error).message).toContain("Redeploy");
		}
		// Callers that do not know the agent (crash scrubbing) still get a config.
		expect(
			buildRuntimeConfig(serverOf("gmod", stored), { secret: SECRET })
				.extraMounts
		).toHaveLength(1);
		// Another game does not need the feature.
		expect(() =>
			buildRuntimeConfig(serverOf("rust"), { features: [], secret: SECRET })
		).not.toThrow();
	});

	test("the A2S query port is sent for every driver", () => {
		expect(configOf("rust").queryPort).toBe(28_017);
		expect(configOf("valheim").queryPort).toBe(2457);
		expect(configOf("project-zomboid").queryPort).toBe(16_261);
		for (const id of ["rust", "valheim", "project-zomboid"] as const) {
			expect(configOf(id).query).toBe("a2s");
		}
		for (const id of ["palworld", "satisfactory", "terraria"] as const) {
			expect(configOf(id).query).toBe("none");
			expect("queryPort" in configOf(id)).toBe(false);
		}
	});

	test("admin ports are published on loopback only, game ports publicly", () => {
		const ports = (id: GameId) =>
			Object.fromEntries(
				configOf(id).ports.map((p) => [`${p.port}/${p.protocol}`, p.public])
			);
		expect(ports("gmod")).toEqual({ "27015/tcp": false, "27015/udp": true });
		expect(ports("l4d2")).toEqual({ "27015/tcp": false, "27015/udp": true });
		expect(ports("rust")).toEqual({
			"28015/udp": true,
			"28016/tcp": false,
			"28017/udp": true,
		});
		expect(ports("valheim")).toEqual({
			"2456/udp": true,
			"2457/udp": true,
			"2458/udp": true,
		});
		expect(ports("palworld")).toEqual({
			"8211/udp": true,
			"8212/tcp": false,
			"25575/tcp": false,
			"27015/udp": true,
		});
		expect(ports("terraria")).toEqual({ "7777/tcp": true });
		expect(ports("satisfactory")).toEqual({
			"7777/tcp": true,
			"7777/udp": true,
			"8888/tcp": true,
		});
		expect(ports("project-zomboid")).toEqual({
			"16261/udp": true,
			"16262/udp": true,
			"27015/tcp": false,
		});
		// No port named rcon, rest or the like is ever public.
		for (const game of NEW_GAMES) {
			for (const port of game.ports) {
				if (["rcon", "rest", "telnet", "admin"].includes(port.name)) {
					expect(port.public).toBe(false);
				}
			}
		}
	});

	test("boolean and enum variables reach the image in its own vocabulary", () => {
		const l4d2 = configOf("l4d2", { STEAM_GROUP_EXCLUSIVE: "true" });
		expect(l4d2.env.STEAM_GROUP_EXCLUSIVE).toBe("1");
		expect("STEAM_GROUP_EXCLUSIVE" in configOf("l4d2").env).toBe(false);
		expect(
			configOf("rust", { RUST_OXIDE_ENABLED: "true" }).env.RUST_OXIDE_ENABLED
		).toBe("1");
		const terraria = configOf("terraria", {
			autocreate: "large",
			difficulty: "master",
			secure: "true",
		});
		expect(terraria.env.autocreate).toBe("3");
		expect(terraria.env.difficulty).toBe("2");
		expect(terraria.env.secure).toBe("1");
	});

	test("the four games of before get the config they got before", () => {
		for (const game of GAME_LIST.filter((g) => isLegacyGameId(g.id))) {
			const config = buildRuntimeConfig(
				serverOf(game.id, fillGeneratedSecrets(game, {}).variables, {
					eula: { acceptedAt: new Date(), acceptedBy: "u" },
				}),
				{ features: [], secret: SECRET }
			);
			expect("stopTimeoutSeconds" in config).toBe(false);
			expect("extraMounts" in config).toBe(false);
			expect("queryPort" in config).toBe(false);
			expect("FAKE_GAME_ID" in config.env).toBe(false);
		}
	});

	test("the local driver's simulated game: one dialect per family, own start line", () => {
		for (const game of GAME_LIST) {
			const config = buildRuntimeConfig(
				serverOf(game.id, {}, { localPort: 41_000 }),
				{ features: [], secret: SECRET }
			);
			expect(config.env.FAKE_GAME_ID).toBe(game.id);
			expect(config.env.FAKE_GAME_PORT).toBe("41000");
			// The simulated game prints the Minecraft-like start line and
			// stops on `stop`, whatever the real game does.
			expect(config.startedPattern).toContain("Done");
			if (game.family === "generic") {
				// Its own start line would never be printed by the simulator.
				expect(config.startedPattern).not.toBe(game.startedPattern);
			}
			expect(config.stopCommand).toBe("stop");
			expect(config.query).toBe("minecraft");
			expect(config.queryPort).toBe(41_000);
			expect(config.ports).toEqual([
				{ port: 41_000, protocol: "tcp", public: true },
			]);
			expect("extraMounts" in config).toBe(false);
			expect("stopTimeoutSeconds" in config).toBe(false);
			expect(GameRuntimeConfigSchema.parse(config)).toEqual(config);
		}
		const valheim = buildRuntimeConfig(
			serverOf("valheim", { SERVER_NAME: "Midgard" }, { localPort: 41_000 }),
			{ secret: SECRET }
		);
		expect(valheim.env.FAKE_GAME_MOTD).toBe("Midgard");
		const rust = buildRuntimeConfig(
			serverOf("rust", { RUST_SERVER_MAXPLAYERS: "75" }, { localPort: 41_000 }),
			{ secret: SECRET }
		);
		expect(rust.env.FAKE_GAME_MAX_PLAYERS).toBe("75");
		// Terraria has no server name variable.
		const terraria = buildRuntimeConfig(
			serverOf("terraria", {}, { localPort: 41_000 }),
			{ secret: SECRET }
		);
		expect("FAKE_GAME_MOTD" in terraria.env).toBe(false);
	});
});

describe("variable rules through the API validator", () => {
	const messages = (gameId: GameId, vars: Record<string, string>) =>
		validateVariables(GAMES[gameId], vars).map((issue) => issue.key);

	test("Valheim: the password needs five characters", () => {
		const issues = validateVariables(GAMES.valheim, { SERVER_PASS: "abcd" });
		expect(issues).toEqual([
			{ key: "SERVER_PASS", message: "Must be at least 5 characters" },
		]);
		expect(messages("valheim", { SERVER_PASS: "abcde" })).toEqual([]);
		// Empty resets to the default, which is then generated again.
		expect(messages("valheim", { SERVER_PASS: "" })).toEqual([]);
		expect(
			fillGeneratedSecrets(GAMES.valheim, {}).variables.SERVER_PASS
		).toHaveLength(32);
	});

	test("Garry's Mod: values that go into the launch arguments are strict", () => {
		for (const bad of [
			"two words",
			"-leading",
			"+leading",
			'quo"te',
			"semi;colon",
			"dollar$",
			"back`tick",
			"pipe|",
			"amp&",
			"a\\b",
			"x".repeat(129),
		]) {
			expect(messages("gmod", { SERVER_PASSWORD: bad })).toEqual([
				"SERVER_PASSWORD",
			]);
			expect(messages("gmod", { RCON_PASSWORD: bad })).toEqual([
				"RCON_PASSWORD",
			]);
		}
		expect(messages("gmod", { WORKSHOP_COLLECTION: "12a" })).toEqual([
			"WORKSHOP_COLLECTION",
		]);
		expect(
			messages("gmod", {
				RCON_PASSWORD: "Abc_123.x",
				SERVER_PASSWORD: "join-me",
				WORKSHOP_COLLECTION: "123456789",
			})
		).toEqual([]);
		// Multi-line values never pass.
		expect(messages("gmod", { NAME: "a\nb" })).toEqual(["NAME"]);
	});

	test("number ranges and whole numbers", () => {
		expect(messages("palworld", { PLAYERS: "33" })).toEqual(["PLAYERS"]);
		expect(messages("palworld", { PLAYERS: "0" })).toEqual(["PLAYERS"]);
		expect(messages("palworld", { PLAYERS: "1.5" })).toEqual(["PLAYERS"]);
		expect(messages("palworld", { PLAYERS: "32" })).toEqual([]);
		expect(messages("rust", { RUST_SERVER_WORLDSIZE: "999" })).toEqual([
			"RUST_SERVER_WORLDSIZE",
		]);
		expect(messages("rust", { RUST_SERVER_WORLDSIZE: "6001" })).toEqual([
			"RUST_SERVER_WORLDSIZE",
		]);
		expect(messages("rust", { RUST_SERVER_WORLDSIZE: "4500" })).toEqual([]);
		expect(messages("terraria", { maxplayers: "256" })).toEqual(["maxplayers"]);
		expect(messages("terraria", { autocreate: "huge" })).toEqual([
			"autocreate",
		]);
	});

	test("unknown keys, masked secrets and the old games behave as before", () => {
		expect(
			validateVariables(GAMES.rust, { NOT_A_VARIABLE: "x" })[0]?.message
		).toBe("Unknown variable");
		// The mask a client sends back for an unchanged secret always passes.
		expect(messages("valheim", { SERVER_PASS: "••••••" })).toEqual([]);
		expect(messages("gmod", { RCON_PASSWORD: "••••••" })).toEqual([]);
		expect(
			validateVariables(GAMES.cs2, { CS2_RCONPW: "ChangeMe" })[0]?.message
		).toBe("This password is too easy to guess; choose another one");
		expect(
			validateVariables(GAMES["minecraft-java"], { MAX_PLAYERS: "abc" })[0]
				?.message
		).toBe("Must be a number");
	});

	test("a generated secret never starts with a dash", () => {
		for (let i = 0; i < 3000; i += 1) {
			const value = generateSecretValue();
			expect(value).toHaveLength(32);
			expect(value.startsWith("-")).toBe(false);
			expect(isLaunchArgValue(value)).toBe(true);
		}
		expect(launchSafeSecret("-abc")).toBe("_abc");
		expect(launchSafeSecret("a-bc")).toBe("a-bc");
	});
});

describe("slug prefixes", () => {
	test("every game has its prefix from the shared table", () => {
		expect(GAME_SLUG_PREFIX).toMatchObject({
			cs2: "cs2",
			gmod: "gmod",
			l4d2: "l4d2",
			"minecraft-bedrock": "mcbe",
			"minecraft-java": "mc",
			palworld: "palworld",
			"project-zomboid": "zomboid",
			rust: "rust",
			satisfactory: "satisfactory",
			terraria: "terraria",
			tf2: "tf2",
			valheim: "valheim",
		});
		for (const game of GAME_LIST) {
			const slug = generateSlug(game.id);
			expect(slug).toMatch(
				new RegExp(`^${GAME_SLUG_PREFIX[game.id]}-[a-z0-9]{8}$`)
			);
			// The slug rule of the API: 3 to 40 characters.
			expect(slug.length).toBeLessThanOrEqual(40);
		}
	});
});

describe("player list files by family", () => {
	const cfg = "banid 0 STEAM_0:1:12345\n// comment\nbanid 0 [U:1:99]\n";

	test("the new Source games parse banned_user.cfg like TF2", () => {
		const expected = [
			{ detail: "permanent ban", name: "STEAM_0:1:12345", uuid: null },
			{ detail: "permanent ban", name: "[U:1:99]", uuid: null },
		];
		for (const id of ["tf2", "cs2", "gmod", "l4d2"]) {
			expect(parsePlayerList(id, "banned", cfg)).toEqual(expected);
		}
	});

	test("a generic game has no list to parse, whatever the content", () => {
		for (const game of GENERIC_GAMES) {
			expect(parsePlayerList(game.id, "banned", cfg)).toEqual([]);
			expect(parsePlayerList(game.id, "ops", '[{"name":"x"}]')).toEqual([]);
		}
	});

	test("Minecraft lists are unchanged", () => {
		expect(
			parsePlayerList("minecraft-java", "ops", '[{"name":"Steve","level":4}]')
		).toEqual([{ detail: "op level 4", name: "Steve", uuid: null }]);
		expect(
			parsePlayerList(
				"minecraft-bedrock",
				"allowlist",
				'[{"name":"Alex","xuid":"1"}]'
			)
		).toEqual([{ detail: null, name: "Alex", uuid: "1" }]);
	});
});

describe("console and wake rules from the definition", () => {
	test("console commands: refused for games that read no stdin", () => {
		const without = GAME_LIST.filter(
			(game) => isCoreGameId(game.id) && !game.consoleInput
		).map((game) => game.id);
		expect<string[]>(without.sort()).toEqual(
			["palworld", "project-zomboid", "rust", "satisfactory", "valheim"].sort()
		);
		for (const id of without) {
			expect(takesConsoleCommands(id)).toBe(false);
			expect(() => assertConsoleInput(id)).toThrow(ApiHttpError);
			try {
				assertConsoleInput(id);
			} catch (error) {
				expect((error as ApiHttpError).status).toBe(400);
				expect((error as ApiHttpError).code).toBe("unsupported");
			}
		}
		for (const id of ["minecraft-java", "tf2", "gmod", "l4d2", "terraria"]) {
			expect(takesConsoleCommands(id)).toBe(true);
			expect(() => assertConsoleInput(id)).not.toThrow();
		}
		// An id this build does not know keeps the behaviour of before.
		expect(takesConsoleCommands("retired-game")).toBe(true);
	});

	test("schedules: no command step for a game without console input", () => {
		const steps = [
			{ action: "restart", type: "power" },
			{ command: "say hi", type: "command" },
		];
		expect(() => assertStepsFitGame("valheim", steps)).toThrow(ApiHttpError);
		expect(() =>
			assertStepsFitGame("valheim", steps.slice(0, 1))
		).not.toThrow();
		expect(() => assertStepsFitGame("terraria", steps)).not.toThrow();
		expect(() => assertStepsFitGame("minecraft-java", steps)).not.toThrow();
	});

	test("wake on connect: Minecraft and Source only", () => {
		for (const game of GAME_LIST) {
			expect(supportsWakeOnConnect(game.id)).toBe(game.family !== "generic");
		}
		const error = wakeUnsupported();
		expect(error.status).toBe(409);
		expect(error.code).toBe("wake_unsupported");
	});

	const hibernated = (gameId: GameId, variables: Record<string, string> = {}) =>
		({
			_id: { toString: () => SERVER_ID },
			autoWake: { enabled: true },
			gameId,
			ipv4: "203.0.113.7",
			name: "My server",
			status: "hibernated",
			variables: new Map(Object.entries(variables)),
		}) as unknown as GameServerDoc;
	const billing = { canRun: () => true };

	test("the waker is assigned the new Source games, with their player limit", () => {
		const gmod = toAssignment(
			hibernated("gmod", { MAXPLAYERS: "32" }),
			billing
		);
		expect(gmod).toMatchObject({
			gameId: "gmod",
			ip: "203.0.113.7",
			maxPlayers: 32,
			ports: [{ port: 27_015, protocol: "udp" }],
			state: "hibernated",
		});
		const l4d2 = toAssignment(hibernated("l4d2"), billing);
		expect(l4d2?.gameId).toBe("l4d2");
		// Left 4 Dead 2 has no player limit variable: the default.
		expect(l4d2?.maxPlayers).toBe(20);
		// The games of before read their own variable, as before.
		expect(maxPlayersFor(hibernated("tf2", { SRCDS_MAXPLAYERS: "24" }))).toBe(
			24
		);
		expect(maxPlayersFor(hibernated("cs2", { CS2_MAXPLAYERS: "12" }))).toBe(12);
		expect(
			maxPlayersFor(hibernated("minecraft-java", { MAX_PLAYERS: "50" }))
		).toBe(50);
	});

	test("a generic game is never assigned to a waker, even with auto-wake stored", () => {
		for (const game of GENERIC_GAMES) {
			expect(toAssignment(hibernated(game.id), billing)).toBeNull();
		}
	});
});

describe("clients from before the batch", () => {
	const legacy: ReadonlySet<ClientCapability> = new Set(["plans-v5"]);
	const none: ReadonlySet<ClientCapability> = new Set();

	test("servers of the new games are hidden without games-v8", () => {
		for (const game of GAME_LIST) {
			const server = { gameId: game.id };
			expect(serverVisibleToClient(server, ALL_CLIENT_CAPABILITIES)).toBe(true);
			expect(serverVisibleToClient(server, legacy)).toBe(
				isLegacyGameId(game.id)
			);
			expect(serverVisibleToClient(server, none)).toBe(isLegacyGameId(game.id));
		}
	});

	test("a single read answers 404 and uses the request's capabilities", () => {
		const server = { gameId: "rust" };
		// Outside a request (loops, the bus): everything is visible.
		expect(() => assertServerVisible(server)).not.toThrow();
		runWithClientCapabilities(legacy, () => {
			expect(serverVisibleToClient(server)).toBe(false);
			let thrown: unknown;
			try {
				assertServerVisible(server);
			} catch (error) {
				thrown = error;
			}
			expect(thrown).toBeInstanceOf(ApiHttpError);
			expect((thrown as ApiHttpError).status).toBe(404);
			expect(() => assertServerVisible({ gameId: "tf2" })).not.toThrow();
		});
		runWithClientCapabilities(ALL_CLIENT_CAPABILITIES, () => {
			expect(() => assertServerVisible(server)).not.toThrow();
		});
	});

	test("the catalog lists only the four old games for them", () => {
		expect(
			gamesForClient(GAME_LIST, legacy)
				.map((game) => game.id)
				.sort()
		).toEqual(["cs2", "minecraft-bedrock", "minecraft-java", "tf2"]);
		// The 12 core games and the game templates.
		expect(gamesForClient(GAME_LIST, ALL_CLIENT_CAPABILITIES)).toHaveLength(
			GAME_LIST.length
		);
	});
});

describe("secrets in composed arguments and copy", () => {
	test("crash scrubbing knows the RCON password inside ARGS", () => {
		const stored = { RCON_PASSWORD: "StoredRcon_1" };
		const withStored = crashSecretValues(
			serverOf("gmod", stored) as unknown as GameServerDoc,
			SECRET
		);
		expect(withStored).toContain("StoredRcon_1");
		const fallback = launchSafeSecret(
			generatedSecretFallback(SECRET, SERVER_ID, "RCON_PASSWORD")
		);
		expect(
			crashSecretValues(serverOf("gmod") as unknown as GameServerDoc, SECRET)
		).toContain(fallback);
	});

	test("the mods hint only names workshop variables where the game has them", () => {
		const reason = (gameId: GameId) =>
			unsupportedReason({ gameId, variables: new Map() });
		expect(reason("gmod")).toContain("workshop variables");
		expect(reason("project-zomboid")).toContain("workshop variables");
		expect(reason("valheim")).toBe(
			"Mods and plugins are available for Minecraft Java servers."
		);
		expect(reason("valheim")).not.toContain("Source");
	});
});
