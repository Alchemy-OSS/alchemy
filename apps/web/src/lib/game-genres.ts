/**
 * The genre filter of the games page (`/games`). Each offered game sits in
 * exactly one genre; a test fails when a new game has none, so the filter
 * never hides a game.
 */

export const GAME_GENRES = [
	{ id: "shooter", label: "Shooters" },
	{ id: "survival", label: "Survival" },
	{ id: "building", label: "Building and sandbox" },
	{ id: "coop", label: "Co-op" },
	{ id: "melee", label: "Melee" },
	{ id: "sports", label: "Sports and racing" },
	{ id: "strategy", label: "Strategy" },
	{ id: "rpg", label: "Role-playing" },
] as const;

export type GameGenreId = (typeof GAME_GENRES)[number]["id"];

const GENRE_GAMES: Record<GameGenreId, readonly string[]> = {
	building: [
		"avorion",
		"factorio",
		"gmod",
		"luanti",
		"mindustry",
		"minecraft-bedrock",
		"minecraft-java",
		"satisfactory",
		"terraria",
	],
	coop: ["barotrauma", "bb2", "kf2", "l4d", "l4d2", "svencoop"],
	melee: ["aoc", "chivalry", "pvkii"],
	rpg: ["nwn", "skyrim-together", "tes3mp", "veloren"],
	shooter: [
		"action-source",
		"arma-reforger",
		"base-defense",
		"black-mesa",
		"cs16",
		"cs2",
		"cs2d",
		"css",
		"czero",
		"dmc",
		"dod",
		"dods",
		"doi",
		"dystopia",
		"fof",
		"harsh-doorstop",
		"hl2dm",
		"hldm",
		"hldms",
		"insurgency",
		"jabroni-brawl",
		"mcv",
		"ns2",
		"ns2-combat",
		"nuclear-option",
		"openarena",
		"opfor",
		"pf2",
		"quake-live",
		"red-eclipse",
		"ricochet",
		"stickybots",
		"tf2",
		"tf2c",
		"tfc",
		"urbanterror",
		"warfork",
		"xonotic",
	],
	sports: ["ddnet", "iosoccer", "mta", "project-cars"],
	strategy: ["freeciv", "openttd"],
	survival: [
		"7dtd",
		"ark",
		"core-keeper",
		"day-of-dragons",
		"necesse",
		"palworld",
		"project-zomboid",
		"rising-world",
		"rust",
		"survive-the-nights",
		"unturned",
		"valheim",
		"vein",
		"vintage-story",
	],
};

const GENRE_BY_GAME = new Map<string, GameGenreId>(
	Object.entries(GENRE_GAMES).flatMap(([genre, ids]) =>
		ids.map((id) => [id, genre as GameGenreId] as const)
	)
);

/** The genre of a game, or null for a game not sorted into one yet. */
export function gameGenre(gameId: string): GameGenreId | null {
	return GENRE_BY_GAME.get(gameId) ?? null;
}
