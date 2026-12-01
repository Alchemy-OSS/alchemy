import { describe, expect, test } from "bun:test";

import { gameVisibleToClient, parseClientCapabilities } from "./api";
import { matchCrashSignatures } from "./crashes";
import { GAME_SLUG_PREFIX, isReservedSubdomain } from "./domains";
import { QUICK_COMMAND_ARG } from "./game-quick-commands";
import {
	GAME_LIST as ALL_GAMES,
	gamesOfFamily as allGamesOfFamily,
	type CoreGameId,
	CoreGameIdSchema,
	composedEnvKeys,
	DEFAULT_STOP_TIMEOUT_SECONDS,
	ExtraMountSchema,
	type GameDefinition,
	GameDefinitionSchema,
	type GameFamily,
	gameCountsPlayers,
	gameStopTimeoutSeconds,
	gameVariableWithRole,
	generatedVariableKeys,
	hasPublicRcon,
	heapMemoryMb,
	imageRepository,
	isBetaGame,
	isCoreGameId,
	isDigestPinnedImage,
	isLaunchArgValue,
	isLegacyGameId,
	isSafeMountSource,
	isSafeMountTarget,
	LAUNCH_ARG_VALUE_MESSAGE,
	LaunchArgumentError,
	LEGACY_GAME_IDS,
	launchSafeSecret,
	resolveGameEnv,
	variableValueIssue,
} from "./games";
import { gameMemoryMb, planSupportsGame, SELLABLE_PLAN_LIST } from "./plans";
import {
	PLAYER_ACTIONS,
	PLAYER_LIST_FILES,
	PlayerActionError,
	playerActionCommands,
} from "./players";
import { AGENT_FEATURES, GameRuntimeConfigSchema } from "./protocol";
import { scheduleTemplatesFor } from "./schedule-templates";
import { wakerListenPorts } from "./waker";

const SLUG_PREFIX = /^[a-z0-9]+$/;

/**
 * This file is about the games defined in code. Game templates are in the
 * registry too since the game-templates work; they have their own tests in
 * `game-templates.test.ts`, so the lists here leave them out.
 */
type GameId = CoreGameId;
const GAME_LIST = ALL_GAMES.filter((definition) =>
	isCoreGameId(definition.id)
) as (GameDefinition & { id: GameId })[];
const GAMES = Object.fromEntries(
	GAME_LIST.map((definition) => [definition.id, definition])
) as Record<GameId, GameDefinition>;
const gamesOfFamily = (family: GameFamily): GameId[] =>
	allGamesOfFamily(family).filter((id): id is GameId => isCoreGameId(id));

const NEW_GAMES: GameId[] = [
	"gmod",
	"l4d2",
	"rust",
	"valheim",
	"palworld",
	"terraria",
	"satisfactory",
	"project-zomboid",
];

const FAMILIES: Record<GameId, GameFamily> = {
	cs2: "source",
	gmod: "source",
	l4d2: "source",
	"minecraft-bedrock": "minecraft-bedrock",
	"minecraft-java": "minecraft-java",
	palworld: "generic",
	"project-zomboid": "generic",
	rust: "generic",
	satisfactory: "generic",
	terraria: "generic",
	tf2: "source",
	valheim: "generic",
};

function game(id: GameId): GameDefinition {
	return GAMES[id];
}

function variable(id: GameId, key: string) {
	const found = game(id).variables.find((v) => v.key === key);
	if (!found) {
		throw new Error(`${id} has no variable ${key}`);
	}
	return found;
}

/** A definition to break in the schema tests (a copy of Terraria). */
function terrariaCopy(): Record<string, unknown> {
	return structuredClone(game("terraria")) as Record<string, unknown>;
}

describe("catalog", () => {
	test("every definition passes the schema and sits under its own id", () => {
		for (const [id, definition] of Object.entries(GAMES)) {
			const parsed = GameDefinitionSchema.safeParse(definition);
			if (!parsed.success) {
				throw new Error(`${id}: ${parsed.error.message}`);
			}
			expect(definition.id).toBe(id as GameId);
		}
		expect(Object.keys(GAMES).sort()).toEqual(
			[...CoreGameIdSchema.options].sort()
		);
		expect(GAME_LIST).toHaveLength(12);
	});

	test("ids are appended after the four first games", () => {
		expect(CoreGameIdSchema.options.slice(0, 4)).toEqual([...LEGACY_GAME_IDS]);
		expect(CoreGameIdSchema.options.slice(4)).toEqual(NEW_GAMES);
		expect(isLegacyGameId("tf2")).toBe(true);
		expect(isLegacyGameId("gmod")).toBe(false);
		expect(isLegacyGameId("nope")).toBe(false);
	});

	test("families, beta and wake-on-connect", () => {
		for (const definition of GAME_LIST) {
			expect(definition.family).toBe(FAMILIES[definition.id]);
			const isNew = NEW_GAMES.includes(definition.id);
			expect(isBetaGame(definition)).toBe(isNew);
			expect(definition.wakeOnConnect).toBe(definition.family !== "generic");
		}
		expect(gamesOfFamily("source").sort()).toEqual([
			"cs2",
			"gmod",
			"l4d2",
			"tf2",
		]);
	});

	test("new images are pinned by digest of the tag they track", () => {
		for (const id of NEW_GAMES) {
			const definition = game(id);
			expect(isDigestPinnedImage(definition.image)).toBe(true);
			expect(isDigestPinnedImage(definition.imageTag)).toBe(false);
			expect(imageRepository(definition.image)).toBe(
				imageRepository(definition.imageTag)
			);
		}
	});

	test("every game has exactly one port named game, and admin ports of new games are private", () => {
		for (const definition of GAME_LIST) {
			expect(definition.ports.filter((p) => p.name === "game")).toHaveLength(1);
		}
		for (const id of NEW_GAMES) {
			const definition = game(id);
			expect(hasPublicRcon(definition)).toBe(false);
			for (const port of definition.ports) {
				if (["rcon", "rest", "telnet", "admin"].includes(port.name)) {
					expect(port.public).toBe(false);
				}
			}
		}
	});

	test("public ports of the new games", () => {
		const publicPorts = (id: GameId) =>
			game(id)
				.ports.filter((p) => p.public)
				.map((p) => `${p.port}/${p.protocol}`)
				.sort();
		expect(publicPorts("gmod")).toEqual(["27015/udp"]);
		expect(publicPorts("l4d2")).toEqual(["27015/udp"]);
		expect(publicPorts("rust")).toEqual(["28015/udp", "28017/udp"]);
		expect(publicPorts("valheim")).toEqual([
			"2456/udp",
			"2457/udp",
			"2458/udp",
		]);
		expect(publicPorts("palworld")).toEqual(["27015/udp", "8211/udp"]);
		expect(publicPorts("terraria")).toEqual(["7777/tcp"]);
		expect(publicPorts("satisfactory")).toEqual([
			"7777/tcp",
			"7777/udp",
			"8888/tcp",
		]);
		expect(publicPorts("project-zomboid")).toEqual(["16261/udp", "16262/udp"]);
	});

	test("generated secrets", () => {
		const generated = Object.fromEntries(
			NEW_GAMES.map((id) => [id, generatedVariableKeys(game(id))])
		);
		expect(generated).toEqual({
			gmod: ["RCON_PASSWORD"],
			l4d2: ["RCON_PASSWORD"],
			palworld: ["ADMIN_PASSWORD"],
			"project-zomboid": ["ADMINPASSWORD", "RCONPASSWORD"],
			rust: ["RUST_RCON_PASSWORD"],
			satisfactory: ["SERVERADMINPASSWORD"],
			terraria: [],
			valheim: ["SERVER_PASS"],
		});
		for (const id of NEW_GAMES) {
			for (const key of generated[id] ?? []) {
				expect(variable(id, key).type).toBe("secret");
			}
		}
	});

	test("four first games keep their behaviour", () => {
		for (const id of LEGACY_GAME_IDS) {
			const definition = game(id);
			expect(definition.beta).toBeUndefined();
			expect(definition.consoleInput).toBe(true);
			expect(definition.extraMounts).toBeUndefined();
			expect(definition.stopTimeoutSeconds).toBeUndefined();
			expect(definition.queryPort).toBeUndefined();
			expect(gameStopTimeoutSeconds(definition)).toBe(
				DEFAULT_STOP_TIMEOUT_SECONDS
			);
			expect(composedEnvKeys(definition)).toEqual([]);
		}
		expect(
			resolveGameEnv(game("tf2"), { SRCDS_RCONPW: "abc" }, { memoryMb: 3328 })
		).toEqual({
			SRCDS_HOSTNAME: "Alchemy TF2",
			SRCDS_MAXPLAYERS: "24",
			SRCDS_PORT: "27015",
			SRCDS_PW: "",
			SRCDS_RCONPW: "abc",
			SRCDS_REGION: "3",
			SRCDS_STARTMAP: "ctf_2fort",
			SRCDS_TV_PORT: "27020",
		});
		expect(
			resolveGameEnv(game("minecraft-java"), {}, { memoryMb: 7424 }).MEMORY
		).toBe("7424M");
	});

	test("console input rules", () => {
		for (const definition of GAME_LIST) {
			if (!definition.consoleInput) {
				expect(definition.stopCommand).toBe("");
				expect(definition.quickCommands).toEqual([]);
			}
			for (const command of definition.quickCommands) {
				expect(command.argPlaceholder !== undefined).toBe(
					command.command.includes(QUICK_COMMAND_ARG)
				);
			}
		}
		expect(game("terraria").stopCommand).toBe("exit");
		expect(game("gmod").stopCommand).toBe("quit");
		expect(game("l4d2").stopCommand).toBe("quit");
	});

	test("stop grace of the games that save on SIGTERM", () => {
		const graces = Object.fromEntries(
			NEW_GAMES.map((id) => [id, gameStopTimeoutSeconds(game(id))])
		);
		expect(graces).toEqual({
			gmod: 10,
			l4d2: 10,
			palworld: 120,
			"project-zomboid": 120,
			rust: 120,
			satisfactory: 120,
			terraria: 10,
			valheim: 120,
		});
	});

	test("query ports", () => {
		expect(game("rust").queryPort).toBe(28_017);
		expect(game("valheim").queryPort).toBe(2457);
		expect(game("project-zomboid").queryPort).toBe(16_261);
		expect(game("palworld").query).toBe("none");
		expect(game("satisfactory").query).toBe("none");
		expect(game("terraria").query).toBe("none");
		expect(gameCountsPlayers(game("palworld"))).toBe(false);
		expect(gameCountsPlayers(game("valheim"))).toBe(true);
		expect(gameCountsPlayers(game("minecraft-bedrock"))).toBe(true);
	});

	test("source games carry what the waker and the player list need", () => {
		for (const id of gamesOfFamily("source")) {
			const definition = game(id);
			expect(definition.sourceInfo).toBeDefined();
			expect(definition.steamAppId).toBeDefined();
			expect(gameVariableWithRole(definition, "rcon-password")).toBeDefined();
		}
		expect(game("gmod").sourceInfo?.folder).toBe("garrysmod");
		expect(game("gmod").steamAppId).toBe(4000);
		expect(game("l4d2").sourceInfo?.folder).toBe("left4dead2");
		expect(game("l4d2").steamAppId).toBe(550);
	});

	test("generic games have a join hint, the GSLT helper only where a GSLT variable exists", () => {
		for (const id of gamesOfFamily("generic")) {
			expect(game(id).joinHint?.length ?? 0).toBeGreaterThan(10);
		}
		const withGslt = GAME_LIST.filter((d) =>
			gameVariableWithRole(d, "gslt")
		).map((d) => d.id);
		expect(withGslt.sort()).toEqual(["cs2", "gmod", "tf2"]);
		expect(variable("gmod", "GSLT").requiredForPublicPlay).toBeUndefined();
	});

	test("Garry's Mod keeps garrysmod/data on the volume", () => {
		expect(game("gmod").extraMounts).toEqual([
			{ source: "garrysmod/data", target: "/home/gmod/server/garrysmod/data" },
		]);
		for (const id of NEW_GAMES) {
			if (id !== "gmod") {
				expect(game(id).extraMounts).toBeUndefined();
			}
		}
	});

	test("Terraria runs as root and keeps the fact sheet's static env", () => {
		const terraria = game("terraria");
		expect(terraria.fileOwner).toBe("0:0");
		expect(terraria.env.priority).toBe("3");
		expect(terraria.env.upnp).toBe("0");
		expect(variable("terraria", "world").default).toBe("world1.wld");
	});

	test("no game adds capabilities", () => {
		for (const id of NEW_GAMES) {
			expect(game(id).capAdd).toBeUndefined();
		}
	});
});

describe("plan fit", () => {
	function smallestPlan(id: GameId): string | undefined {
		return SELLABLE_PLAN_LIST.find((plan) => planSupportsGame(plan, game(id)))
			?.id;
	}

	test("smallest sellable plan per new game", () => {
		const smallest = Object.fromEntries(
			NEW_GAMES.map((id) => [id, smallestPlan(id)])
		);
		expect(smallest).toEqual({
			gmod: "spark",
			l4d2: "spark",
			palworld: "blaze",
			"project-zomboid": "ember",
			rust: "ember",
			satisfactory: "blaze",
			terraria: "spark",
			valheim: "ember",
		});
	});

	test("Palworld and Satisfactory do not fit the 8 GB plan", () => {
		const eightGb = SELLABLE_PLAN_LIST.find((plan) => plan.memoryMb === 8192);
		expect(eightGb).toBeDefined();
		if (eightGb) {
			expect(gameMemoryMb(eightGb)).toBeLessThan(
				game("satisfactory").minMemoryMb
			);
			expect(planSupportsGame(eightGb, game("palworld"))).toBe(false);
		}
	});

	test("the recommended plan of every game supports it", () => {
		for (const definition of GAME_LIST) {
			const plan = SELLABLE_PLAN_LIST.find(
				(p) => p.id === definition.recommendedPlan
			);
			expect(plan).toBeDefined();
			if (plan) {
				expect(planSupportsGame(plan, definition)).toBe(true);
			}
		}
	});
});

describe("resolveGameEnv", () => {
	test("Garry's Mod composes its launch arguments into ARGS", () => {
		expect(composedEnvKeys(game("gmod"))).toEqual(["ARGS"]);
		const env = resolveGameEnv(
			game("gmod"),
			{
				RCON_PASSWORD: "rc0n_Secret",
				SERVER_PASSWORD: "",
				WORKSHOP_COLLECTION: "123456",
			},
			{ memoryMb: 3328 }
		);
		expect(env.ARGS).toBe(
			"+rcon_password rc0n_Secret +sv_region 255 +host_workshop_collection 123456"
		);
		expect(env.RCON_PASSWORD).toBeUndefined();
		expect(env.SERVER_PASSWORD).toBeUndefined();
		expect(env.REGION).toBeUndefined();
		expect(env.PRODUCTION).toBe("1");
		expect(env.AUTOUPDATE).toBe("0");
		expect(env.PORT).toBe("27015");
		expect(env.MAP).toBe("gm_construct");
	});

	test("a generated secret is filled before the launch arguments are built", () => {
		const asked: string[] = [];
		const env = resolveGameEnv(
			game("gmod"),
			{},
			{
				fillGenerated: (v) => {
					asked.push(v.key);
					return "fallback_Secret";
				},
				memoryMb: 3328,
			}
		);
		expect(asked).toEqual(["RCON_PASSWORD"]);
		expect(env.ARGS).toBe("+rcon_password fallback_Secret +sv_region 255");
	});

	test("a value that would inject a launch argument is refused without echoing it", () => {
		for (const bad of [
			"-condebug",
			"+exec evil",
			"a b",
			"pa;ss",
			"$HOME",
			"`id`",
			'quo"te',
			"back\\slash",
			"a|b",
			"a&b",
			"a<b",
			"a>b",
			"tab\there",
		]) {
			let caught: unknown;
			try {
				resolveGameEnv(
					game("gmod"),
					{ SERVER_PASSWORD: bad },
					{ memoryMb: 3328 }
				);
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(LaunchArgumentError);
			expect((caught as Error).message).not.toContain(bad);
			expect((caught as LaunchArgumentError).key).toBe("SERVER_PASSWORD");
		}
	});

	test("envValues translate booleans and enums", () => {
		const terraria = resolveGameEnv(game("terraria"), {}, { memoryMb: 3328 });
		expect(terraria.autocreate).toBe("2");
		expect(terraria.difficulty).toBe("0");
		expect(terraria.secure).toBe("1");
		expect(terraria.seed).toBeUndefined();
		const l4d2Off = resolveGameEnv(game("l4d2"), {}, { memoryMb: 3328 });
		expect(l4d2Off.STEAM_GROUP_EXCLUSIVE).toBeUndefined();
		expect(l4d2Off.EXTRA_ARGS).toBe("-norestart");
		const l4d2On = resolveGameEnv(
			game("l4d2"),
			{ STEAM_GROUP_EXCLUSIVE: "true" },
			{ memoryMb: 3328 }
		);
		expect(l4d2On.STEAM_GROUP_EXCLUSIVE).toBe("1");
		const rust = resolveGameEnv(game("rust"), {}, { memoryMb: 7424 });
		expect(rust.RUST_OXIDE_ENABLED).toBe("0");
		expect(rust.RUST_SERVER_URL).toBe("");
		expect(rust.RUST_SERVER_QUERYPORT).toBe("28017");
	});

	test("Project Zomboid gets 75 percent of the game memory as heap", () => {
		expect(heapMemoryMb(7424)).toBe(5568);
		expect(heapMemoryMb(3329)).toBe(2496);
		const env = resolveGameEnv(game("project-zomboid"), {}, { memoryMb: 7424 });
		expect(env.MEMORY).toBe("5568m");
	});
});

describe("variable values", () => {
	test("launch argument values", () => {
		const password = variable("gmod", "SERVER_PASSWORD");
		expect(variableValueIssue(password, "Abc_def-1.2")).toBeNull();
		expect(variableValueIssue(password, "")).toBeNull();
		expect(variableValueIssue(password, "-abc")).toBe(LAUNCH_ARG_VALUE_MESSAGE);
		expect(variableValueIssue(password, "+abc")).toBe(LAUNCH_ARG_VALUE_MESSAGE);
		expect(variableValueIssue(password, "a b")).toBe(LAUNCH_ARG_VALUE_MESSAGE);
		expect(variableValueIssue(password, "x".repeat(129))).toBe(
			LAUNCH_ARG_VALUE_MESSAGE
		);
		expect(variableValueIssue(password, "a\nb")).toBe("Must be a single line");
		const collection = variable("gmod", "WORKSHOP_COLLECTION");
		expect(variableValueIssue(collection, "12ab")).toBe(
			"Use the numeric id of the collection"
		);
	});

	test("generated secrets always fit a launch argument", () => {
		const alphabet =
			"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
		for (const first of alphabet) {
			const value = launchSafeSecret(`${first}${"a".repeat(31)}`);
			expect(value).toHaveLength(32);
			expect(isLaunchArgValue(value)).toBe(true);
		}
		expect(launchSafeSecret("-abc")).toBe("_abc");
		expect(launchSafeSecret("abc-")).toBe("abc-");
	});

	test("numbers, ranges and whole numbers", () => {
		const size = variable("rust", "RUST_SERVER_WORLDSIZE");
		expect(variableValueIssue(size, "3500")).toBeNull();
		expect(variableValueIssue(size, "999")).toBe("Must be at least 1000");
		expect(variableValueIssue(size, "6001")).toBe("Must be at most 6000");
		expect(variableValueIssue(size, "3500.5")).toBe("Must be a whole number");
		expect(variableValueIssue(size, "big")).toBe("Must be a number");
		const players = variable("palworld", "PLAYERS");
		expect(variableValueIssue(players, "33")).toBe("Must be at most 32");
	});

	test("Valheim password needs 5 characters", () => {
		const pass = variable("valheim", "SERVER_PASS");
		expect(variableValueIssue(pass, "abcd")).toBe(
			"Must be at least 5 characters"
		);
		expect(variableValueIssue(pass, "abcde")).toBeNull();
	});

	test("patterns, enums and booleans", () => {
		const world = variable("terraria", "world");
		expect(variableValueIssue(world, "my_world.wld")).toBeNull();
		expect(variableValueIssue(world, "../x.wld")).not.toBeNull();
		const size = variable("terraria", "autocreate");
		expect(variableValueIssue(size, "huge")).toBe(
			"Must be one of: small, medium, large"
		);
		const oxide = variable("rust", "RUST_OXIDE_ENABLED");
		expect(variableValueIssue(oxide, "yes")).toBe('Must be "true" or "false"');
		const rcon = variable("rust", "RUST_RCON_PASSWORD");
		expect(variableValueIssue(rcon, "a/b")).not.toBeNull();
		const palName = variable("palworld", "SERVER_NAME");
		expect(variableValueIssue(palName, 'a "b"')).toBe(
			"Must not contain double quotes"
		);
	});

	test("every default value is accepted", () => {
		for (const definition of GAME_LIST) {
			for (const v of definition.variables) {
				const issue = variableValueIssue(v, v.default);
				if (issue) {
					throw new Error(`${definition.id} ${v.key}: ${issue}`);
				}
			}
		}
	});
});

describe("definition schema rules", () => {
	test("a generic game cannot wake on connect and needs a join hint", () => {
		const waking = { ...terrariaCopy(), wakeOnConnect: true };
		expect(GameDefinitionSchema.safeParse(waking).success).toBe(false);
		const noHint = { ...terrariaCopy(), joinHint: undefined };
		expect(GameDefinitionSchema.safeParse(noHint).success).toBe(false);
	});

	test("quick commands and a stop command need console input", () => {
		const copy = { ...terrariaCopy(), consoleInput: false };
		expect(GameDefinitionSchema.safeParse(copy).success).toBe(false);
		const quiet = {
			...terrariaCopy(),
			consoleInput: false,
			quickCommands: [],
			stopCommand: "",
		};
		expect(GameDefinitionSchema.safeParse(quiet).success).toBe(true);
	});

	test("a source game needs sourceInfo and a 16 bit app id", () => {
		const gmod = structuredClone(game("gmod")) as Record<string, unknown>;
		expect(
			GameDefinitionSchema.safeParse({ ...gmod, sourceInfo: undefined }).success
		).toBe(false);
		expect(
			GameDefinitionSchema.safeParse({ ...gmod, steamAppId: 70_000 }).success
		).toBe(false);
	});

	test("launch arguments cannot compose into a customer variable", () => {
		const gmod = structuredClone(game("gmod"));
		const into = gmod.variables.map((v) =>
			v.key === "SERVER_PASSWORD"
				? { ...v, launchArg: { env: "MAP", flag: "+sv_password" } }
				: v
		);
		expect(
			GameDefinitionSchema.safeParse({ ...gmod, variables: into }).success
		).toBe(false);
	});

	test("a query port must be one of the ports", () => {
		const rust = structuredClone(game("rust"));
		expect(
			GameDefinitionSchema.safeParse({ ...rust, queryPort: 28_099 }).success
		).toBe(false);
	});

	test("a role is used once per game", () => {
		const tf2 = structuredClone(game("tf2"));
		const twice = tf2.variables.map((v) =>
			v.key === "SRCDS_PW" ? { ...v, role: "rcon-password" as const } : v
		);
		expect(
			GameDefinitionSchema.safeParse({ ...tf2, variables: twice }).success
		).toBe(false);
	});
});

describe("extra mounts", () => {
	test("source paths", () => {
		expect(isSafeMountSource("garrysmod/data")).toBe(true);
		expect(isSafeMountSource("a")).toBe(true);
		for (const bad of [
			"",
			"/abs",
			"trailing/",
			"a//b",
			"../up",
			"a/../b",
			"./a",
			"a/.",
			"a:b",
			"a b",
			"a\\b",
			"a\nb",
			"x".repeat(256),
		]) {
			expect(isSafeMountSource(bad)).toBe(false);
		}
	});

	test("target paths", () => {
		expect(isSafeMountTarget("/home/gmod/server/garrysmod/data")).toBe(true);
		for (const bad of ["/", "relative", "/a/../b", "/a//b", "/a:b", "/a/"]) {
			expect(isSafeMountTarget(bad)).toBe(false);
		}
		expect(
			ExtraMountSchema.safeParse({ source: "../x", target: "/x" }).success
		).toBe(false);
	});

	test("a mount must not hide the data mount or map to another path", () => {
		const gmod = structuredClone(game("gmod"));
		const hiding = {
			...gmod,
			extraMounts: [{ source: "x", target: "/home/gmod" }],
		};
		expect(GameDefinitionSchema.safeParse(hiding).success).toBe(false);
		const elsewhere = {
			...gmod,
			extraMounts: [
				{ source: "other", target: "/home/gmod/server/garrysmod/data" },
			],
		};
		expect(GameDefinitionSchema.safeParse(elsewhere).success).toBe(false);
	});

	test("the runtime config carries mounts and the stop grace as optional fields", () => {
		const base = {
			autoStart: true,
			cpuLimit: 2,
			dataMountPath: "/home/gmod/server",
			env: {},
			fileOwner: "1000:1000",
			gameId: "gmod",
			image: game("gmod").image,
			memoryLimitMb: 3328,
			ports: [],
			query: "a2s",
			startedPattern: "x",
			stopCommand: "quit",
		};
		const old = GameRuntimeConfigSchema.parse(base);
		expect(old.extraMounts).toBeUndefined();
		expect(old.stopTimeoutSeconds).toBeUndefined();
		const parsed = GameRuntimeConfigSchema.parse({
			...base,
			extraMounts: game("gmod").extraMounts,
			stopTimeoutSeconds: 120,
		});
		expect(parsed.extraMounts).toHaveLength(1);
		expect(
			GameRuntimeConfigSchema.safeParse({
				...base,
				extraMounts: [{ source: "../etc", target: "/etc" }],
			}).success
		).toBe(false);
		expect(
			GameRuntimeConfigSchema.safeParse({ ...base, stopTimeoutSeconds: 151 })
				.success
		).toBe(false);
		expect(AGENT_FEATURES).toContain("stop-timeout");
		expect(AGENT_FEATURES).toContain("extra-mounts");
	});
});

describe("players", () => {
	test("source games act like TF2, generic games have no list and no action", () => {
		for (const id of gamesOfFamily("source")) {
			expect(PLAYER_ACTIONS[id]).toEqual(["kick", "ban", "pardon"]);
		}
		for (const id of gamesOfFamily("generic")) {
			expect(PLAYER_ACTIONS[id]).toEqual([]);
			expect(PLAYER_LIST_FILES[id]).toEqual([]);
		}
		const input = { action: "ban" as const, userId: 7 };
		expect(playerActionCommands("gmod", input)).toEqual(
			playerActionCommands("tf2", input)
		);
		expect(playerActionCommands("l4d2", input)).toEqual([
			"banid 0 7 kick",
			"writeid",
		]);
		expect(() =>
			playerActionCommands("rust", { action: "kick", name: "x" })
		).toThrow(PlayerActionError);
	});
});

describe("waker", () => {
	test("listens only on ports of games it can wake", () => {
		const keys = wakerListenPorts().map((p) => `${p.port}/${p.protocol}`);
		const expected = new Set<string>();
		for (const definition of GAME_LIST) {
			if (!definition.wakeOnConnect) {
				continue;
			}
			for (const port of definition.ports) {
				if (port.public) {
					expected.add(`${port.port}/${port.protocol}`);
				}
			}
		}
		expect(keys.sort()).toEqual([...expected].sort());
		// Ports only generic games use are not opened on the waker VM.
		for (const key of ["28015/udp", "2456/udp", "8211/udp", "16261/udp"]) {
			expect(keys).not.toContain(key);
		}
	});
});

describe("schedule templates", () => {
	const ctx = (gameId: GameId) => ({
		backupSlots: false,
		gameId,
		offsiteBackups: false,
		timezone: "UTC",
		trial: false,
	});
	const ids = (gameId: GameId) =>
		scheduleTemplatesFor(ctx(gameId)).map((template) => template.id);

	test("console warnings only for games that read the console", () => {
		expect(ids("rust")).not.toContain("daily-restart-warnings");
		expect(ids("rust")).not.toContain("weekly-backup-restart");
		expect(ids("terraria")).toContain("daily-restart-warnings");
		expect(ids("tf2")).toContain("daily-restart-warnings");
	});

	test("sleep overnight needs a player count", () => {
		expect(ids("palworld")).not.toContain("sleep-overnight");
		expect(ids("satisfactory")).not.toContain("sleep-overnight");
		expect(ids("valheim")).toContain("sleep-overnight");
		expect(ids("minecraft-bedrock")).toContain("sleep-overnight");
	});

	test("the four first games keep every template they had", () => {
		expect(ids("minecraft-java")).toEqual([
			"daily-restart-warnings",
			"nightly-backup",
			"sleep-overnight",
			"save-world",
			"weekly-backup-restart",
		]);
	});
});

describe("crashes, slugs and clients", () => {
	test("the Steam signature applies to games with a GSLT", () => {
		const lines = ["STEAM validation rejected (invalid GSLT token)"];
		expect(matchCrashSignatures(lines, "gmod")).toEqual(["steam-validation"]);
		expect(matchCrashSignatures(lines, "l4d2")).toEqual([]);
		expect(matchCrashSignatures(lines, "cs2")).toEqual(["steam-validation"]);
	});

	test("default slugs of every game are reserved", () => {
		const prefixes = Object.values(GAME_SLUG_PREFIX);
		expect(new Set(prefixes).size).toBe(prefixes.length);
		for (const prefix of prefixes) {
			expect(prefix).toMatch(SLUG_PREFIX);
			expect(isReservedSubdomain(`${prefix}-k3j9x2a1`)).toBe(true);
		}
		expect(GAME_SLUG_PREFIX["minecraft-java"]).toBe("mc");
		expect(isReservedSubdomain("gmod")).toBe(false);
	});

	test("servers of new games reach only clients with games-v8", () => {
		const old = parseClientCapabilities("plans-v5");
		const current = parseClientCapabilities("plans-v5,games-v8");
		expect(gameVisibleToClient("tf2", old)).toBe(true);
		expect(gameVisibleToClient("gmod", old)).toBe(false);
		expect(gameVisibleToClient("gmod", current)).toBe(true);
	});
});
