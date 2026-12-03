/**
 * Game templates (no database): every template game is created and started
 * through the local driver's simulated stack, the config a real agent would
 * get is checked, and every driver that starts real VMs refuses them.
 */
import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fillGeneratedSecrets, validateVariables } from "@alchemy/db/variables";
import type { ClientCapability } from "@alchemy/shared/api";
import {
	LAUNCH_ARGS_ENV,
	STEAM_RUNNER_ENV,
	STEAM_RUNNER_IMAGE_PLACEHOLDER,
} from "@alchemy/shared/game-template-runner";
import {
	GAME_LIST,
	type GameDefinition,
	isCommunityGame,
	isCoreGameId,
	LAUNCH_ARG_VALUE_MESSAGE,
	LaunchArgumentError,
	templateGames,
} from "@alchemy/shared/games";
import { gameMemoryMb, PLANS, planSupportsGame } from "@alchemy/shared/plans";
import { GameRuntimeConfigSchema } from "@alchemy/shared/protocol";

import {
	assertTemplateGameAllowed,
	gameRefusal,
	gamesForClient,
	SIMULATED_STACK_DRIVER,
	templateGameRefusal,
} from "../src/lib/game-rules";
import { buildRuntimeConfig } from "../src/lib/runtime-config";
import { generateSlug } from "../src/lib/slug";
import {
	AlchemyDriver,
	refuseTemplateGame,
} from "../src/provisioner/drivers/alchemy";
import { LocalDriver } from "../src/provisioner/drivers/local";
import type {
	DriverContext,
	DriverServer,
} from "../src/provisioner/drivers/types";
import { buildCatalog } from "../src/routes/catalog";

const SECRET = "s".repeat(32);
/** A server slug: the game prefix and eight random characters. */
const SLUG = /^[a-z0-9]+-[a-z0-9]{8}$/;
const DIGITS = /^\d+$/;
/** The program of a launch line: a file in the data folder. */
const PROGRAM = /^\.\/[A-Za-z0-9_.-]+$/;
/** One launch argument with nothing left to expand and no separator in it. */
const PLAIN_ARGUMENT = /^[A-Za-z0-9_.:@,=/%^+-]+$/;
const SERVER_ID = "507f1f77bcf86cd799439011";
const TEMPLATE_GAMES = templateGames();
const CORE_GAMES = GAME_LIST.filter((game) => isCoreGameId(game.id));

/** Driver names: the simulated stack, and the driver that starts real VMs. */
const LOCAL = "local";
const REAL = "alchemy";

/** A new server of the game as the create path stores it. */
const serverOf = (
	game: GameDefinition,
	extra: Record<string, unknown> = {}
) => ({
	_id: { toString: () => SERVER_ID },
	desiredState: "running" as const,
	gameId: game.id,
	localPort: null,
	planId: game.recommendedPlan,
	variables: new Map(Object.entries(fillGeneratedSecrets(game, {}).variables)),
	...extra,
});

const driverServer = (
	game: GameDefinition,
	extra: Record<string, unknown> = {}
) =>
	({
		_id: { toString: () => SERVER_ID },
		autoWake: { enabled: true },
		gameId: game.id,
		location: "fsn1",
		slug: generateSlug(game.id),
		status: "running",
		...extra,
	}) as unknown as DriverServer;

const contextOf = (
	server: DriverServer,
	action: DriverContext["action"],
	lines: string[] = []
): DriverContext => ({
	action,
	agentToken: "t".repeat(40),
	log: (line) => lines.push(line),
	server,
	signal: new AbortController().signal,
	updateServer: () => Promise.resolve(),
	waitForAgent: () => Promise.resolve(true),
});

describe("the template games", () => {
	test("there are ten, all community and beta", () => {
		expect(TEMPLATE_GAMES).toHaveLength(10);
		for (const game of TEMPLATE_GAMES) {
			expect(isCommunityGame(game)).toBe(true);
			expect(game.beta).toBe(true);
		}
	});

	test("each one fits the plan it recommends", () => {
		for (const game of TEMPLATE_GAMES) {
			expect(planSupportsGame(PLANS[game.recommendedPlan], game)).toBe(true);
		}
	});
});

describe("create and start in the simulated stack", () => {
	test("the create path accepts the defaults and gives a slug", () => {
		for (const game of TEMPLATE_GAMES) {
			expect(() => assertTemplateGameAllowed(game.id, LOCAL)).not.toThrow();
			expect(validateVariables(game, {})).toEqual([]);
			expect(
				validateVariables(game, fillGeneratedSecrets(game, {}).variables)
			).toEqual([]);
			const slug = generateSlug(game.id);
			expect(slug).toMatch(SLUG);
			expect(slug.length).toBeLessThanOrEqual(40);
		}
	});

	test("the local driver's simulated game starts for every template game", () => {
		for (const game of TEMPLATE_GAMES) {
			const config = buildRuntimeConfig(serverOf(game, { localPort: 41_000 }), {
				features: [],
				secret: SECRET,
			});
			expect(GameRuntimeConfigSchema.parse(config)).toEqual(config);
			expect(config.gameId).toBe(game.id);
			expect(config.env.FAKE_GAME_ID).toBe(game.id);
			expect(config.env.FAKE_GAME_PORT).toBe("41000");
			// The simulated game prints its own start line and stops on `stop`.
			expect(config.startedPattern).toContain("Done");
			expect(config.stopCommand).toBe("stop");
			expect(config.query).toBe("minecraft");
			expect(config.queryPort).toBe(41_000);
			expect(config.ports).toEqual([
				{ port: 41_000, protocol: "tcp", public: true },
			]);
			expect(config.autoStart).toBe(true);
			expect(config.memoryLimitMb).toBe(
				gameMemoryMb(PLANS[game.recommendedPlan])
			);
		}
	});

	test("the local driver sleeps them, with wake on join only for Source games", async () => {
		const repoRoot = await mkdtemp(join(tmpdir(), "game-templates-"));
		try {
			for (const game of TEMPLATE_GAMES) {
				let asked = false;
				const driver = new LocalDriver({
					controlPlaneUrl: "http://localhost:3000",
					repoRoot,
					resolveWakerServerId: () => {
						asked = true;
						return Promise.resolve("4242");
					},
				});
				const result = await driver.run(
					contextOf(driverServer(game), "hibernate")
				);
				expect(asked).toBe(game.family === "source");
				expect(result.wakerServerId).toBe(
					game.family === "source" ? "4242" : null
				);
			}
		} finally {
			await rm(repoRoot, { force: true, recursive: true });
		}
	});
});

describe("the config a real agent would get", () => {
	const configOf = (game: GameDefinition, variables?: Record<string, string>) =>
		buildRuntimeConfig(
			variables
				? serverOf(game, { variables: new Map(Object.entries(variables)) })
				: serverOf(game),
			{ features: ["stop-timeout", "extra-mounts"], secret: SECRET }
		);

	test("runner image, no capability, the launch line as one argument per line", () => {
		for (const game of TEMPLATE_GAMES) {
			const config = configOf(game);
			expect(GameRuntimeConfigSchema.parse(config)).toEqual(config);
			expect(config.image).toBe(STEAM_RUNNER_IMAGE_PLACEHOLDER);
			expect(config.container.capAdd).toEqual([]);
			expect(config.dataMountPath).toBe("/data");
			expect(config.fileOwner).toBe("1000:1000");
			expect(config.env[STEAM_RUNNER_ENV.appId]).toMatch(DIGITS);
			const line = (config.env[LAUNCH_ARGS_ENV] ?? "").split("\n");
			expect(line[0]).toMatch(PROGRAM);
			for (const arg of line) {
				// Nothing is left to expand, and no argument could be read as two.
				expect(arg).toMatch(PLAIN_ARGUMENT);
			}
			// No variable is an env of its own.
			for (const variable of game.variables) {
				expect(variable.key in config.env).toBe(false);
			}
			// Admin ports stay on the loopback of the VM.
			for (const port of config.ports) {
				const defined = game.ports.find(
					(p) => p.port === port.port && p.protocol === port.protocol
				);
				expect(port.public).toBe(defined?.public ?? false);
			}
		}
	});

	test("a value that is not one plain word is refused when it is set", () => {
		const editable = TEMPLATE_GAMES.flatMap((game) =>
			game.variables
				.filter((variable) => variable.type === "string")
				.map((variable) => ({ game, variable }))
		);
		expect(editable.length).toBeGreaterThan(0);
		for (const { game, variable } of editable) {
			for (const bad of ["two words", "a;b", "$(id)", "-x", "a\nb", "`id`"]) {
				const issues = validateVariables(game, { [variable.key]: bad });
				expect(issues.map((issue) => issue.key)).toEqual([variable.key]);
			}
		}
		const unturned = TEMPLATE_GAMES.find((game) => game.id === "unturned");
		expect(unturned).toBeDefined();
		if (unturned) {
			// A secret goes into the launch line too.
			expect(validateVariables(unturned, { SRV_PW: "two words" })).toEqual([
				{
					key: "SRV_PW",
					message: "Use letters, digits, _ . and - without spaces",
				},
			]);
			expect(validateVariables(unturned, { SRV_PW: "hunter2" })).toEqual([]);
		}
		expect(LAUNCH_ARG_VALUE_MESSAGE).toContain("without spaces");
	});

	test("a bad value written around the API stops the start, without showing it", () => {
		for (const game of TEMPLATE_GAMES) {
			const [variable] = game.variables;
			if (!variable) {
				continue;
			}
			let caught: unknown = null;
			try {
				configOf(game, { [variable.key]: "x; rm -rf /data" });
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(LaunchArgumentError);
			expect((caught as Error).message).not.toContain("rm -rf");
		}
	});
});

describe("real VMs refuse template games", () => {
	test("only the simulated stack takes a community game", () => {
		const local = new LocalDriver({
			controlPlaneUrl: "http://localhost:3000",
			repoRoot: tmpdir(),
		});
		expect<string>(local.name).toBe(SIMULATED_STACK_DRIVER);
		for (const game of TEMPLATE_GAMES) {
			expect(templateGameRefusal(game.id, LOCAL)).toBeNull();
			expect(templateGameRefusal(game.id, REAL)).toContain("community game");
			// A driver this code has never heard of counts as real VMs.
			for (const driver of ["some-new-driver", "", "Local", "local "]) {
				expect(templateGameRefusal(game.id, driver)).not.toBeNull();
			}
			expect(() => assertTemplateGameAllowed(game.id, REAL)).toThrow(
				"community game"
			);
		}
	});

	test("a built runner image does not let a community game onto a real VM", () => {
		const digest = `sha256:${"ab".repeat(32)}`;
		for (const game of TEMPLATE_GAMES) {
			const built = { ...game, image: `example/steam-runner@${digest}` };
			expect(gameRefusal(built, REAL)).toContain("community game");
			expect(gameRefusal(built, LOCAL)).toBeNull();
		}
	});

	test("the placeholder image stops a game of any tier on a real VM", () => {
		for (const game of TEMPLATE_GAMES) {
			const full = { ...game, tier: "full" as const };
			expect(gameRefusal(full, REAL)).toContain("runner image is not built");
			expect(gameRefusal(full, LOCAL)).toBeNull();
		}
	});

	test("the 12 core games are never refused", () => {
		expect(CORE_GAMES).toHaveLength(12);
		for (const game of CORE_GAMES) {
			for (const driver of [LOCAL, REAL, "some-new-driver"]) {
				expect(templateGameRefusal(game.id, driver)).toBeNull();
			}
		}
		expect(templateGameRefusal("not-a-game", REAL)).toBeNull();
	});

	test("the alchemy driver refuses every job that would leave a VM running", () => {
		for (const game of TEMPLATE_GAMES) {
			for (const action of ["deploy", "wake", "redeploy"] as const) {
				expect(() =>
					refuseTemplateGame(contextOf(driverServer(game), action))
				).toThrow("community game");
			}
			// Putting such a server away must always work.
			for (const action of ["hibernate", "destroy"] as const) {
				expect(() =>
					refuseTemplateGame(contextOf(driverServer(game), action))
				).not.toThrow();
			}
		}
		for (const game of CORE_GAMES) {
			expect(() =>
				refuseTemplateGame(contextOf(driverServer(game), "deploy"))
			).not.toThrow();
		}
	});

	test("AlchemyDriver.run stops before it looks anything up or starts the CLI", async () => {
		const repoRoot = await mkdtemp(join(tmpdir(), "game-templates-"));
		try {
			for (const game of TEMPLATE_GAMES) {
				const calls: string[] = [];
				const driver = new AlchemyDriver({
					controlPlaneUrl: "https://api.test",
					dnsZone: null,
					hcloudToken: "h".repeat(64),
					repoRoot,
					resolveGameFirewallId: () => {
						calls.push("firewall");
						return Promise.resolve(null);
					},
					resolveWakerServerId: () => {
						calls.push("waker");
						return Promise.resolve(null);
					},
					sshKeys: null,
				});
				const lines: string[] = [];
				for (const action of ["deploy", "wake", "redeploy"] as const) {
					await expect(
						driver.run(contextOf(driverServer(game), action, lines))
					).rejects.toThrow("community game");
				}
				// No lookup, and no command line was built or logged.
				expect(calls).toEqual([]);
				expect(lines).toEqual([]);
			}
		} finally {
			await rm(repoRoot, { force: true, recursive: true });
		}
	});
});

describe("the catalog", () => {
	const V8 = new Set<ClientCapability>(["plans-v5", "games-v8"]);
	const V5 = new Set<ClientCapability>(["plans-v5"]);
	const ids = (games: { id: string }[]) => games.map((game) => game.id).sort();
	const templateIds = ids(TEMPLATE_GAMES);

	test("a deployment on real VMs does not offer template games", () => {
		for (const catalog of [
			buildCatalog("disabled"),
			buildCatalog("disabled", REAL),
		]) {
			expect(catalog.games).toHaveLength(12);
			expect(catalog.games.some((game) => isCommunityGame(game))).toBe(false);
			for (const plan of catalog.plans) {
				for (const id of plan.supportedGames) {
					expect(templateIds).not.toContain(id);
				}
			}
		}
	});

	test("the simulated stack offers them, but never to a client without games-v8", () => {
		const catalog = buildCatalog("disabled", LOCAL);
		expect(catalog.games).toHaveLength(22);
		expect(ids(gamesForClient(catalog.games, V8))).toEqual(ids(GAME_LIST));
		const old = gamesForClient(catalog.games, V5);
		expect(old).toHaveLength(4);
		expect(old.some((game) => isCommunityGame(game))).toBe(false);
		expect(gamesForClient(catalog.games, new Set())).toHaveLength(4);
	});
});
