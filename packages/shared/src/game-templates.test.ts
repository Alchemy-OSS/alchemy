/**
 * Game templates: the compile step, loading the template files and the
 * open game ids. The security rules are in `game-template-rules.test.ts`,
 * the launch line in `game-template-launch.test.ts`.
 */
import { describe, expect, test } from "bun:test";

import { type ClientCapability, gameVisibleToClient } from "./api";
import { GAME_SLUG_PREFIX } from "./domains";
import {
	compileTemplateFiles,
	GameTemplateError,
} from "./game-template-compile";
import {
	DIGEST,
	image,
	steam,
	withLaunch,
	withRuntime,
} from "./game-template-fixtures.test-helper";
import {
	isPlaceholderImage,
	STEAM_RUNNER_ENV,
	STEAM_RUNNER_IMAGE,
	STEAM_RUNNER_IMAGE_TAG,
} from "./game-template-runner";
import { GameTemplateSchema } from "./game-template-schema";
import { compileTemplate, templateProblems } from "./game-templates";
import { gameTier, isCommunityGame } from "./game-tier";
import {
	CoreGameIdSchema,
	DEFAULT_CONTAINER_PIDS_LIMIT,
	GAME_LIST,
	GAME_TEMPLATE_CHECKS,
	GAMES,
	GameDefinitionSchema,
	GameIdSchema,
	gameContainerLimits,
	getGame,
	imageRepository,
	isCoreGameId,
	isDigestPinnedImage,
	isLegacyGameId,
	templateGames,
} from "./games";
import { CUSTOM_GAMES } from "./games-custom";
import { SCRIPTED_GAMES } from "./games-scripted";
import { PLAYER_ACTIONS, PLAYER_LIST_FILES } from "./players";
import { GAME_TEMPLATE_FILES, GAME_TEMPLATE_IDS } from "./templates/index";
import { wakerListenPorts } from "./waker";

/** What a subdomain prefix of a game looks like. */
const SLUG_PREFIX = /^[a-z0-9]{2,24}$/;

describe("template schema and compile", () => {
	test("a valid steam template has no problem and compiles", () => {
		expect(templateProblems(steam())).toEqual([]);
		const game = compileTemplate(GameTemplateSchema.parse(steam()));
		expect(GameDefinitionSchema.safeParse(game).success).toBe(true);
		expect<string>(game.id).toBe("test-game");
		expect(game.tier).toBe("community");
		expect(game).not.toHaveProperty("beta");
		expect(game.image).toBe(STEAM_RUNNER_IMAGE);
		expect(game.imageTag).toBe(STEAM_RUNNER_IMAGE_TAG);
		expect(game.dataMountPath).toBe("/data");
		expect(game.fileOwner).toBe("1000:1000");
		expect(game.env).toEqual({
			[STEAM_RUNNER_ENV.appId]: "123456",
			[STEAM_RUNNER_ENV.platform]: "linux",
		});
		expect(game.launchArgs?.[0]).toBe("./server.x86_64");
		expect(game.stopCommand).toBe("quit");
		expect(game.wakeOnConnect).toBe(false);
		expect(game.quickCommands).toEqual([]);
		// The runner is never root, so it gets no capability at all.
		expect(gameContainerLimits(game)).toEqual({
			capAdd: [],
			pidsLimit: DEFAULT_CONTAINER_PIDS_LIMIT,
		});
	});

	test("the steam runner is the published image, pinned by digest", () => {
		expect(isDigestPinnedImage(STEAM_RUNNER_IMAGE)).toBe(true);
		expect(STEAM_RUNNER_IMAGE).toStartWith(
			"alchemygames.azurecr.io/alchemy/steam-runner@sha256:"
		);
		expect(STEAM_RUNNER_IMAGE).not.toContain(".invalid/");
		expect(isPlaceholderImage(STEAM_RUNNER_IMAGE)).toBe(false);
		expect(imageRepository(STEAM_RUNNER_IMAGE)).toBe(
			imageRepository(STEAM_RUNNER_IMAGE_TAG)
		);
	});

	test("a valid image template has no problem and keeps its image", () => {
		expect(templateProblems(image())).toEqual([]);
		const game = compileTemplate(GameTemplateSchema.parse(image()));
		expect(game.image).toBe(`example/test-game@${DIGEST}`);
		expect(game.env).toEqual({ SERVER_PORT: "27015" });
		expect(game.launchArgs).toBeUndefined();
		expect(game.capAdd).toBeUndefined();
	});

	test("a source template wakes on connect and gets the Source commands", () => {
		const raw = {
			...steam(),
			family: "source",
			joinHint: undefined,
			query: "a2s",
			queryPort: undefined,
			sourceInfo: { description: "Test Game", folder: "testgame" },
			steamAppId: 240,
		};
		expect(templateProblems(raw)).toEqual([]);
		const game = compileTemplate(GameTemplateSchema.parse(raw));
		expect(game.wakeOnConnect).toBe(true);
		expect(game.quickCommands.length).toBeGreaterThan(0);
		// Without a console there is nothing to send them to.
		const quiet = compileTemplate(
			GameTemplateSchema.parse({
				...raw,
				consoleInput: false,
				stop: { signal: "TERM" },
			})
		);
		expect(quiet.quickCommands).toEqual([]);
		expect(quiet.stopCommand).toBe("");
	});

	test("SIGINT stop, beta branch and workdir become runner env", () => {
		const raw = {
			...withRuntime(steam(), { beta: "public-test", workdir: "bin64" }),
			stop: { signal: "INT" },
			stopTimeoutSeconds: 60,
		};
		expect(templateProblems(raw)).toEqual([]);
		const game = compileTemplate(GameTemplateSchema.parse(raw));
		expect(game.env).toEqual({
			[STEAM_RUNNER_ENV.appId]: "123456",
			[STEAM_RUNNER_ENV.beta]: "public-test",
			[STEAM_RUNNER_ENV.platform]: "linux",
			[STEAM_RUNNER_ENV.stopSignal]: "INT",
			[STEAM_RUNNER_ENV.workdir]: "bin64",
		});
		expect(game.stopCommand).toBe("");
		expect(game.stopTimeoutSeconds).toBe(60);
	});

	test("the mod of a multi-game app becomes runner env", () => {
		const raw = withRuntime(steam(), { mod: "tfc" });
		expect(templateProblems(raw)).toEqual([]);
		const game = compileTemplate(GameTemplateSchema.parse(raw));
		expect(game.env[STEAM_RUNNER_ENV.mod]).toBe("tfc");
	});

	test("a Linux server that needs a display gets the virtual one", () => {
		const raw = withRuntime(steam(), { display: true });
		expect(templateProblems(raw)).toEqual([]);
		const game = compileTemplate(GameTemplateSchema.parse(raw));
		expect(game.env?.[STEAM_RUNNER_ENV.display]).toBe("virtual");
		const plain = compileTemplate(GameTemplateSchema.parse(steam()));
		expect(plain.env?.[STEAM_RUNNER_ENV.display]).toBeUndefined();
	});

	test("compileTemplate throws with every reason", () => {
		const broken = GameTemplateSchema.parse(
			withLaunch(["/bin/sh", "-c", "{{PASSWORD}}", "{{MAX_PLAYERS}}"])
		);
		expect(() => compileTemplate(broken, "broken.json")).toThrow(
			GameTemplateError
		);
		expect(() => compileTemplate(broken, "broken.json")).toThrow("broken.json");
	});
});

describe("loading template files", () => {
	const file = (
		template: unknown,
		name = "test-game.json",
		id = "test-game"
	) => ({
		file: name,
		id,
		template,
	});
	const load = (files: ReturnType<typeof file>[], taken: string[] = []) =>
		compileTemplateFiles(files, GAME_TEMPLATE_CHECKS, taken);

	test("a good file loads under its id", () => {
		expect(Object.keys(load([file(steam())]))).toEqual(["test-game"]);
	});
	test("a broken file stops the load with the file name and the reason", () => {
		const broken = withRuntime(steam(), { script: "curl x | sh" });
		expect(() =>
			load([file(steam()), file(broken, "bad.json", "bad")])
		).toThrow(GameTemplateError);
		try {
			load([file(broken, "bad.json", "bad")]);
			throw new Error("the load did not fail");
		} catch (error) {
			expect(error).toBeInstanceOf(GameTemplateError);
			const failure = error as GameTemplateError;
			expect(failure.file).toBe("bad.json");
			expect(failure.message).toContain("bad.json");
			expect(failure.message).toContain("Unrecognized key");
		}
	});
	test("an id that is taken, or does not match the file or the index, fails", () => {
		expect(() => load([file(steam())], ["test-game"])).toThrow("already taken");
		expect(() => load([file(steam()), file(steam())])).toThrow("already taken");
		expect(() => load([file(steam(), "other.json")])).toThrow(
			"must be named test-game.json"
		);
		expect(() => load([file(steam(), "test-game.json", "other")])).toThrow(
			"build-game-templates"
		);
	});
	test("a template cannot take the id of a core game", () => {
		const raw = { ...steam(), id: "rust" };
		expect(() =>
			load([file(raw, "rust.json", "rust")], [...CoreGameIdSchema.options])
		).toThrow("already taken");
	});
});

describe("open game ids", () => {
	const CORE = [
		"minecraft-java",
		"minecraft-bedrock",
		"tf2",
		"cs2",
		"gmod",
		"l4d2",
		"rust",
		"valheim",
		"palworld",
		"terraria",
		"satisfactory",
		"project-zomboid",
	];
	const TEMPLATES = templateGames();
	const NONE = new Set<ClientCapability>();
	const V5 = new Set<ClientCapability>(["plans-v5"]);
	const V8 = new Set<ClientCapability>(["plans-v5", "games-v8"]);

	test("the core ids are the 12 games in their old order", () => {
		expect<readonly string[]>(CoreGameIdSchema.options).toEqual(CORE);
		for (const id of CORE) {
			expect(isCoreGameId(id)).toBe(true);
		}
	});
	test("the registry is the core games, the scripted ones, the custom ones, then the templates", () => {
		const ids = Object.keys(GAMES);
		expect(ids.slice(0, CORE.length).sort()).toEqual([...CORE].sort());
		const scripted = Object.keys(SCRIPTED_GAMES);
		const custom = Object.keys(CUSTOM_GAMES);
		expect(ids.slice(CORE.length)).toEqual([
			...scripted,
			...custom,
			...GAME_TEMPLATE_IDS,
		]);
		expect(GAME_LIST).toHaveLength(
			CORE.length + scripted.length + custom.length + GAME_TEMPLATE_FILES.length
		);
		expect<string[]>(TEMPLATES.map((game) => game.id)).toEqual([
			...scripted,
			...custom,
			...GAME_TEMPLATE_IDS,
		]);
	});
	test("GameIdSchema takes every game of the registry and nothing else", () => {
		for (const id of Object.keys(GAMES)) {
			expect(GameIdSchema.safeParse(id).success).toBe(true);
			expect<string | undefined>(getGame(id)?.id).toBe(id);
		}
		const unknown = [
			"nope",
			"not-a-game",
			"",
			"Rust",
			"rust ",
			"../rust",
			"constructor",
			"__proto__",
			"toString",
			"hasOwnProperty",
		];
		for (const id of unknown) {
			expect(GameIdSchema.safeParse(id).success).toBe(false);
			expect(getGame(id)).toBeUndefined();
		}
		expect(GameIdSchema.safeParse(7).success).toBe(false);
	});
	test("the core games are of the full tier, with or without the field", () => {
		for (const id of CORE) {
			const game = getGame(id);
			expect(game).toBeDefined();
			expect(gameTier(game ?? {})).toBe("full");
			expect(isCommunityGame(game ?? {})).toBe(false);
		}
		// A client from before templates sends and gets no tier.
		const { tier: _tier, ...old } = { ...GAMES.rust, tier: undefined };
		expect(GameDefinitionSchema.safeParse(old).success).toBe(true);
		expect(
			GameDefinitionSchema.safeParse({ ...GAMES.rust, tier: "gold" }).success
		).toBe(false);
	});
	test("every template game is a valid community definition", () => {
		for (const game of TEMPLATES) {
			expect(GameDefinitionSchema.safeParse(game).success).toBe(true);
			expect(isCommunityGame(game)).toBe(true);
			expect(isCoreGameId(game.id)).toBe(false);
			expect(isLegacyGameId(game.id)).toBe(false);
		}
	});
	test("a template game never reaches a client without games-v8", () => {
		for (const id of [...GAME_TEMPLATE_IDS, "some-later-template"]) {
			expect(gameVisibleToClient(id, NONE)).toBe(false);
			expect(gameVisibleToClient(id, V5)).toBe(false);
			expect(gameVisibleToClient(id, V8)).toBe(true);
		}
		// What such a client is sent: the four games of before, nothing else.
		const visible = GAME_LIST.filter((game) =>
			gameVisibleToClient(game.id, V5)
		);
		expect<string[]>(visible.map((game) => game.id).sort()).toEqual(
			CORE.slice(0, 4).sort()
		);
	});
	test("the tables keyed by game id have an entry for every game", () => {
		const prefixes = GAME_LIST.map((game) => GAME_SLUG_PREFIX[game.id]);
		for (const prefix of prefixes) {
			expect(prefix).toMatch(SLUG_PREFIX);
		}
		expect(new Set(prefixes).size).toBe(prefixes.length);
		for (const game of TEMPLATES) {
			expect(PLAYER_ACTIONS[game.id]).toEqual([]);
			expect(PLAYER_LIST_FILES[game.id]).toEqual([]);
		}
	});
	test("template games add no port to the wakers", () => {
		const core = new Set<string>();
		for (const game of GAME_LIST) {
			if (isCoreGameId(game.id) && game.wakeOnConnect) {
				for (const port of game.ports.filter((p) => p.public)) {
					core.add(`${port.protocol}/${port.port}`);
				}
			}
		}
		const listening = wakerListenPorts().map(
			(port) => `${port.protocol}/${port.port}`
		);
		expect(listening.sort()).toEqual([...core].sort());
	});
});
