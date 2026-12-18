/**
 * Games off the passed list (`@alchemy/shared/games-passed`) stay off the
 * live site and real VMs.
 *
 * The template games are registered (the agent can run them with the
 * steam runner image), but until a game passes its boot test and its id is
 * added to the passed list (as Counter-Strike 1.6, Killing Floor 2, Core
 * Keeper and the games of batches 1 and 2 were), it is not listed in the catalog, a new server
 * of it is refused with 400 `game_not_offered`, and no provisioner driver
 * but the simulated stack's starts it. These tests prove that through the
 * real catalog, the real create route on the `alchemy` driver, the driver
 * gate and the runtime config every start sends.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { CreateServerInputSchema } from "@alchemy/shared/api";
import {
	isPlaceholderImage,
	STEAM_RUNNER_ENV,
	STEAM_RUNNER_IMAGE,
} from "@alchemy/shared/game-template-runner";
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { GAME_LIST, GAMES, type GameId } from "@alchemy/shared/games";
import { isPassedGame, PASSED_GAME_IDS } from "@alchemy/shared/games-passed";
import {
	GAME_TEMPLATE_FILES,
	GAME_TEMPLATE_IDS,
} from "@alchemy/shared/templates/index";

import { ApiHttpError } from "../src/lib/errors";
import {
	GAME_NOT_OFFERED,
	gameForNewServer,
	realVmRefusal,
} from "../src/lib/game-rules";
import { buildRuntimeConfig } from "../src/lib/runtime-config";
import { refuseOnRealVm } from "../src/provisioner/drivers/admin-router";
import type { DriverServer } from "../src/provisioner/drivers/types";
import { buildCatalog } from "../src/routes/catalog";
import { createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

const createBody = (gameId: string) => ({
	acceptEula: true,
	gameId,
	location: "fsn1",
	name: "Template game",
	planId: "spark",
});

/** The error `fn` throws (fails the test when it throws nothing). */
function thrown(fn: () => unknown): unknown {
	try {
		fn();
	} catch (error) {
		return error;
	}
	throw new Error("expected a throw");
}

const DIGITS = /^\d+$/;

/** The template games still waiting for their boot test (off the passed list). */
const WAITING = GAME_TEMPLATE_IDS.filter((id) => !isPassedGame(id));
/** The template games that passed the boot test (on the passed list). */
const PASSED_TEMPLATES = GAME_TEMPLATE_IDS.filter((id) => isPassedGame(id));

describe("games off the passed list", () => {
	test("the template games are registered; only the passed ones are offered", () => {
		expect(WAITING.length).toBeGreaterThan(0);
		expect<string[]>(PASSED_TEMPLATES).toEqual([
			"7dtd",
			"action-source",
			"aoc",
			"ark",
			"arma-reforger",
			"avorion",
			"barotrauma",
			"base-defense",
			"bb2",
			"black-mesa",
			"chivalry",
			"core-keeper",
			"cs16",
			"cs2d",
			"css",
			"czero",
			"day-of-dragons",
			"dmc",
			"dod",
			"dods",
			"doi",
			"dystopia",
			"factorio",
			"fof",
			"freeciv",
			"harsh-doorstop",
			"hl2dm",
			"hldm",
			"hldms",
			"insurgency",
			"iosoccer",
			"jabroni-brawl",
			"kf2",
			"l4d",
			"luanti",
			"mcv",
			"mindustry",
			"mta",
			"necesse",
			"ns2-combat",
			"ns2",
			"nuclear-option",
			"nwn",
			"openarena",
			"openttd",
			"opfor",
			"project-cars",
			"pvkii",
			"quake-live",
			"red-eclipse",
			"ricochet",
			"rising-world",
			"skyrim-together",
			"stickybots",
			"survive-the-nights",
			"svencoop",
			"tes3mp",
			"tfc",
			"unturned",
			"urbanterror",
			"vein",
			"veloren",
			"vintage-story",
			"warfork",
			"xonotic",
		]);
		const offered = new Set<string>(OFFERED_GAME_LIST.map((game) => game.id));
		for (const id of GAME_TEMPLATE_IDS) {
			expect(GAMES[id].id).toBe(id);
			expect(offered.has(id)).toBe(isPassedGame(id));
		}
		expect([...offered].sort()).toEqual([...PASSED_GAME_IDS].sort());
		// Plus the bring-your-own game: created, never listed (custom-game.test.ts).
		expect(GAME_LIST.length).toBe(PASSED_GAME_IDS.length + WAITING.length + 1);
	});

	test("the catalog lists the passed games only", () => {
		const catalog = buildCatalog("disabled");
		expect(catalog.games.map((game) => game.id).sort()).toEqual(
			[...PASSED_GAME_IDS].sort()
		);
		const listed = new Set<string>(
			catalog.plans.flatMap((plan) => plan.supportedGames)
		);
		for (const id of WAITING) {
			expect(listed.has(id)).toBe(false);
		}
	});

	test("a new server of a waiting template game is refused with game_not_offered", () => {
		for (const id of WAITING) {
			// The id parses (old servers and the agent know it) ...
			expect(CreateServerInputSchema.safeParse(createBody(id)).success).toBe(
				true
			);
			// ... but no server of it can be created.
			const error = thrown(() => gameForNewServer(id));
			expect(error).toBeInstanceOf(ApiHttpError);
			expect((error as ApiHttpError).status).toBe(400);
			expect((error as ApiHttpError).code).toBe(GAME_NOT_OFFERED);
		}
		for (const id of PASSED_GAME_IDS) {
			expect(gameForNewServer(id)).toBe(GAMES[id]);
		}
		expect(gameForNewServer("nope")).toBeUndefined();
	});

	test("no real driver starts a waiting template game; the simulated stack may", () => {
		for (const id of WAITING) {
			expect(realVmRefusal(id, "alchemy")).toContain("not offered");
			expect(realVmRefusal(id, "azure")).toContain("not offered");
			expect(realVmRefusal(id, "local")).toBeNull();
		}
		for (const id of PASSED_GAME_IDS) {
			expect(realVmRefusal(id, "alchemy")).toBeNull();
		}
		expect(realVmRefusal("nope", "alchemy")).toBeNull();
	});

	test("the driver gate lets a template game server be put away", () => {
		const server = { gameId: "zps" } as DriverServer;
		expect(() =>
			refuseOnRealVm({ action: "deploy", scope: null, server }, "alchemy")
		).toThrow("not offered");
		expect(() =>
			refuseOnRealVm({ action: "wake", scope: null, server }, "hetzner")
		).toThrow("not offered");
		refuseOnRealVm({ action: "destroy", scope: null, server }, "alchemy");
		refuseOnRealVm({ action: "hibernate", scope: null, server }, "alchemy");
		refuseOnRealVm({ action: "deploy", scope: null, server }, "local");
		refuseOnRealVm(
			{ action: "deploy", scope: null, server: { gameId: "tf2" } as never },
			"alchemy"
		);
	});

	test("the runtime config of a steam template game runs the steam runner", () => {
		const steam = GAME_TEMPLATE_FILES.filter(
			(file) =>
				(file.template as { runtime: { kind: string } }).runtime.kind ===
				"steam"
		);
		expect(steam.length).toBeGreaterThan(0);
		for (const { id, template } of GAME_TEMPLATE_FILES) {
			const config = buildRuntimeConfig({
				desiredState: "running",
				gameId: id as GameId,
				localPort: null,
				planId: "spark",
				variables: new Map(),
			});
			expect(isPlaceholderImage(config.image)).toBe(false);
			if (
				(template as { runtime: { kind: string } }).runtime.kind !== "steam"
			) {
				// Open-source games run their own official image.
				expect(config.image).not.toBe(STEAM_RUNNER_IMAGE);
				continue;
			}
			expect(config.image).toBe(STEAM_RUNNER_IMAGE);
			expect(config.env[STEAM_RUNNER_ENV.appId]).toMatch(DIGITS);
			expect(config.env[STEAM_RUNNER_ENV.launch]).toBeTruthy();
		}
	});
});

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

const itMongo = mongoTest(() => mongo);

describe("the create route on the alchemy driver", () => {
	itMongo(
		"POST /api/servers refuses every template game not passed with 400 game_not_offered",
		async () => {
			const app = createTestApp({ config: { provisionerDriver: "alchemy" } });
			const owner = await createUser("template-owner");
			for (const id of WAITING) {
				const response = await app.request(
					owner,
					"POST",
					"/api/servers",
					createBody(id)
				);
				expect(response.status).toBe(400);
				const body = (await response.json()) as {
					error: { code: string; message: string };
				};
				expect(body.error.code).toBe(GAME_NOT_OFFERED);
				expect(body.error.message).toContain("not offered");
			}
			expect(await GameServer.countDocuments({ userId: owner.id })).toBe(0);
		}
	);
});
