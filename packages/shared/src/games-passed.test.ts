import { describe, expect, test } from "bun:test";

import { getOfferedGame, OFFERED_GAME_LIST } from "./game-tier";
import { CoreGameIdSchema, GAMES, GameIdSchema, getGame } from "./games";
import { isPassedGame, PASSED_GAME_IDS } from "./games-passed";
import { ScriptedGameIdSchema } from "./games-scripted";
import { GAME_TEMPLATE_IDS } from "./templates";

/** The games live on the site before the template engine landed. */
const LIVE_GAME_IDS = [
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

/**
 * The template games whose boot test passed: run e5-run1 (12 Dec 2026),
 * then batch 1 runs b1r2, b1r3 and b1r3-baro, then batch 2 runs b2r1, b2r2
 * and b2r3, then batch 3 runs b3r1 to b3r8 (13 Dec 2026).
 */
const PASSED_TEMPLATE_IDS = [
	"cs16",
	"kf2",
	"core-keeper",
	"css",
	"dods",
	"hl2dm",
	"l4d",
	"black-mesa",
	"fof",
	"insurgency",
	"doi",
	"7dtd",
	"unturned",
	"barotrauma",
	"czero",
	"dod",
	"tfc",
	"hldm",
	"opfor",
	"ricochet",
	"dmc",
	"svencoop",
	"hldms",
	"pvkii",
	"bb2",
	"quake-live",
	"ns2",
	"dystopia",
	"openarena",
	"red-eclipse",
	"ark",
	"avorion",
	"vein",
	"necesse",
	"rising-world",
	"mcv",
	"iosoccer",
	"factorio",
	"mindustry",
	"luanti",
	"vintage-story",
	"action-source",
	"day-of-dragons",
	"chivalry",
	"base-defense",
	"jabroni-brawl",
	"warfork",
	"aoc",
	"arma-reforger",
	"harsh-doorstop",
	"nuclear-option",
	"survive-the-nights",
	"project-cars",
	"xonotic",
	"mta",
	"openttd",
	"urbanterror",
	"cs2d",
	"tes3mp",
	"freeciv",
	"nwn",
	"skyrim-together",
	"veloren",
	"stickybots",
	"ns2-combat",
];

/**
 * The games with a start script, defined in code (`games-scripted.ts`), not as
 * templates: boot-tested on 17 Dec 2026 (proof-24).
 */
const PASSED_SCRIPTED_IDS = ["tf2c", "pf2", "ddnet"];

describe("passed games", () => {
	test("the passed list is the live games, the passed templates and the scripted games", () => {
		expect<string[]>([...PASSED_GAME_IDS]).toEqual([
			...LIVE_GAME_IDS,
			...PASSED_TEMPLATE_IDS,
			...PASSED_SCRIPTED_IDS,
		]);
		expect(new Set(PASSED_GAME_IDS).size).toBe(PASSED_GAME_IDS.length);
	});

	test("every passed game is registered", () => {
		for (const id of PASSED_GAME_IDS) {
			expect(getGame(id)).toBe(GAMES[id]);
			expect(isPassedGame(id)).toBe(true);
		}
		expect([...CoreGameIdSchema.options].sort() as string[]).toEqual(
			[...LIVE_GAME_IDS].sort()
		);
	});

	test("the template games are registered; only passed ones are offered", () => {
		expect(GAME_TEMPLATE_IDS.length).toBeGreaterThan(0);
		for (const id of GAME_TEMPLATE_IDS) {
			expect(getGame(id)?.id).toBe(id);
			expect(GameIdSchema.safeParse(id).success).toBe(true);
			const passed = PASSED_TEMPLATE_IDS.includes(id);
			expect(isPassedGame(id)).toBe(passed);
			expect(getOfferedGame(id)?.id).toBe(passed ? id : undefined);
		}
		expect(OFFERED_GAME_LIST.map((game) => game.id)).not.toContain("zps");
	});

	test("the games with a start script are registered and offered", () => {
		expect([...ScriptedGameIdSchema.options].sort() as string[]).toEqual(
			[...PASSED_SCRIPTED_IDS].sort()
		);
		for (const id of PASSED_SCRIPTED_IDS) {
			expect(GameIdSchema.safeParse(id).success).toBe(true);
			expect(getOfferedGame(id)?.id as string).toBe(id);
		}
	});

	test("unknown ids are not passed", () => {
		for (const id of ["", "__proto__", "toString", "CS2", "minecraft"]) {
			expect(isPassedGame(id)).toBe(false);
		}
	});
});
