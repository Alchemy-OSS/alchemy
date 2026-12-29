import type { GameId } from "./games";
import type { PlanId } from "./plans";
import { recommendedPlanOnSale } from "./plans-v9-switch";

/**
 * The offered games as short facts: what menus, the footer, search boxes and
 * the landing page show. The catalog itself (`./games`, with every variable,
 * template and schema) is about 280 KB of code; importing it only to print
 * game names put it into the first download of every page (#56). Code that
 * runs in the browser on public pages reads this list; anything that needs
 * more than these fields reads `OFFERED_GAME_LIST` (`./game-tier`).
 *
 * Written by hand and checked against the catalog by offered-games.test.ts:
 * a new or changed game fails that test, which prints the expected line.
 */
export interface OfferedGame {
	firstBootMinutes: number;
	id: GameId;
	name: string;
	/** Number of the public game port. */
	port: number;
	recommendedPlan: PlanId;
	shortName: string;
}

type Row = readonly [
	id: GameId,
	name: string,
	shortName: string,
	recommendedPlan: PlanId,
	port: number,
	firstBootMinutes: number,
];

/** One line per game, in the order of `OFFERED_GAME_LIST`. */
// biome-ignore format: one line per game keeps the table readable.
const ROWS: readonly Row[] = [
	["cs2", "Counter-Strike 2", "CS2", "blaze", 27_015, 30],
	["minecraft-bedrock", "Minecraft: Bedrock Edition", "Bedrock", "spark", 19_132, 5],
	["minecraft-java", "Minecraft: Java Edition", "Minecraft", "ember", 25_565, 6],
	["tf2", "Team Fortress 2", "TF2", "ember", 27_015, 12],
	["gmod", "Garry's Mod", "GMod", "spark", 27_015, 10],
	["l4d2", "Left 4 Dead 2", "L4D2", "spark", 27_015, 10],
	["palworld", "Palworld", "Palworld", "blaze", 8211, 10],
	["project-zomboid", "Project Zomboid", "Zomboid", "ember", 16_261, 7],
	["rust", "Rust", "Rust", "ember", 28_015, 20],
	["satisfactory", "Satisfactory", "Satisfactory", "blaze", 7777, 10],
	["terraria", "Terraria", "Terraria", "spark", 7777, 4],
	["valheim", "Valheim", "Valheim", "ember", 2456, 5],
	["ddnet", "DDraceNetwork", "DDNet", "spark", 27_015, 5],
	["pf2", "Pre-Fortress 2", "PF2", "spark", 27_015, 15],
	["tf2c", "Team Fortress 2 Classified", "TF2C", "ember", 27_015, 25],
	["7dtd", "7 Days to Die", "7DTD", "ember", 26_900, 45],
	["action-source", "Action: Source", "Action: Source", "spark", 27_015, 20],
	["aoc", "Age of Chivalry", "Age of Chivalry", "spark", 27_015, 15],
	["ark", "ARK: Survival Evolved", "ARK", "blaze", 7777, 60],
	["arma-reforger", "Arma Reforger", "Reforger", "blaze", 2001, 40],
	["avorion", "Avorion", "Avorion", "spark", 27_000, 15],
	["barotrauma", "Barotrauma", "Barotrauma", "spark", 27_015, 10],
	["base-defense", "Base Defense", "Base Defense", "spark", 27_015, 15],
	["bb2", "BrainBread 2", "BrainBread 2", "spark", 27_015, 15],
	["black-mesa", "Black Mesa", "Black Mesa", "blaze", 27_015, 20],
	["chivalry", "Chivalry: Medieval Warfare", "Chivalry", "spark", 7777, 20],
	["core-keeper", "Core Keeper", "Core Keeper", "spark", 27_015, 15],
	["cs16", "Counter-Strike 1.6", "CS 1.6", "spark", 27_015, 10],
	["cs2d", "CS2D", "CS2D", "spark", 36_963, 10],
	["css", "Counter-Strike: Source", "CS:S", "spark", 27_015, 15],
	["czero", "Counter-Strike: Condition Zero", "CS: CZ", "spark", 27_015, 10],
	["day-of-dragons", "Day of Dragons", "Day of Dragons", "ember", 7777, 30],
	["dmc", "Deathmatch Classic", "DMC", "spark", 27_015, 10],
	["dod", "Day of Defeat", "DoD", "spark", 27_015, 10],
	["dods", "Day of Defeat: Source", "DoD:S", "spark", 27_015, 10],
	["doi", "Day of Infamy", "DoI", "ember", 27_015, 40],
	["dystopia", "Dystopia", "Dystopia", "spark", 27_015, 15],
	["factorio", "Factorio", "Factorio", "spark", 34_197, 5],
	["fof", "Fistful of Frags", "FoF", "spark", 27_015, 15],
	["freeciv", "Freeciv", "Freeciv", "spark", 5556, 5],
	["harsh-doorstop", "Operation: Harsh Doorstop", "Harsh Doorstop", "ember", 7777, 30],
	["hl2dm", "Half-Life 2: Deathmatch", "HL2DM", "spark", 27_015, 10],
	["hldm", "Half-Life Deathmatch", "HLDM", "spark", 27_015, 10],
	["hldms", "Half-Life Deathmatch: Source", "HLDM: Source", "spark", 27_015, 15],
	["insurgency", "Insurgency", "Insurgency", "ember", 27_015, 30],
	["iosoccer", "IOSoccer", "IOSoccer", "spark", 27_015, 20],
	["jabroni-brawl", "Jabroni Brawl: Episode 3", "Jabroni Brawl", "spark", 27_015, 25],
	["kf2", "Killing Floor 2", "KF2", "blaze", 7777, 45],
	["l4d", "Left 4 Dead", "L4D", "spark", 27_015, 20],
	["luanti", "Luanti", "Luanti", "spark", 30_000, 5],
	["mcv", "Military Conflict: Vietnam", "MCV", "blaze", 27_015, 30],
	["mindustry", "Mindustry", "Mindustry", "spark", 6567, 5],
	["mta", "Multi Theft Auto: San Andreas", "MTA:SA", "spark", 22_003, 10],
	["necesse", "Necesse", "Necesse", "spark", 14_159, 10],
	["ns2-combat", "Natural Selection 2: Combat", "NS2: Combat", "ember", 27_015, 20],
	["ns2", "Natural Selection 2", "NS2", "spark", 27_015, 20],
	["nuclear-option", "Nuclear Option", "Nuclear Option", "ember", 7777, 20],
	["nwn", "Neverwinter Nights: Enhanced Edition", "NWN:EE", "spark", 5121, 10],
	["openarena", "OpenArena", "OpenArena", "spark", 27_960, 5],
	["openttd", "OpenTTD", "OpenTTD", "spark", 3979, 15],
	["opfor", "Half-Life: Opposing Force", "Opposing Force", "spark", 27_015, 10],
	["project-cars", "Project CARS", "Project CARS", "spark", 27_015, 10],
	["pvkii", "Pirates, Vikings and Knights II", "PVKII", "spark", 27_015, 15],
	["quake-live", "Quake Live", "Quake Live", "spark", 27_960, 10],
	["red-eclipse", "Red Eclipse", "Red Eclipse", "spark", 28_801, 5],
	["ricochet", "Ricochet", "Ricochet", "spark", 27_015, 10],
	["rising-world", "Rising World", "Rising World", "ember", 4255, 15],
	["skyrim-together", "Skyrim Together Reborn", "Skyrim Together", "spark", 10_578, 5],
	["stickybots", "StickyBots", "StickyBots", "spark", 27_015, 10],
	["survive-the-nights", "Survive the Nights", "Survive the Nights", "ember", 7950, 20],
	["svencoop", "Sven Co-op", "Sven Co-op", "spark", 27_015, 10],
	["tes3mp", "TES3MP (Morrowind Multiplayer)", "TES3MP", "spark", 25_565, 10],
	["tfc", "Team Fortress Classic", "TFC", "spark", 27_015, 10],
	["unturned", "Unturned", "Unturned", "spark", 27_015, 15],
	["urbanterror", "Urban Terror", "Urban Terror", "spark", 27_960, 10],
	["vein", "VEIN", "VEIN", "ember", 7777, 30],
	["veloren", "Veloren", "Veloren", "spark", 14_004, 15],
	["vintage-story", "Vintage Story", "Vintage Story", "ember", 42_420, 10],
	["warfork", "Warfork", "Warfork", "spark", 44_400, 15],
	["xonotic", "Xonotic", "Xonotic", "spark", 26_000, 10],
];

/** The offered games, in catalog order. */
export const OFFERED_GAMES: readonly OfferedGame[] = ROWS.map(
	([id, name, shortName, recommendedPlan, port, firstBootMinutes]) => ({
		firstBootMinutes,
		id,
		name,
		port,
		recommendedPlan: recommendedPlanOnSale(recommendedPlan),
		shortName,
	})
);
