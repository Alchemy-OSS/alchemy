import { OFFERED_GAME_LIST } from "./game-tier";
import type { GameDefinition, GameId } from "./games";

/**
 * The games sorted into a few short groups, so the menus and the footer list
 * them in sections instead of one long column. Every game sits in exactly one
 * group (game-groups.test.ts checks it); a game missing from these lists still
 * shows, in a last "More games" group, until it is placed.
 */
const GROUPS: readonly {
	games: GameId[];
	id: string;
	/** Heading in the footer, where the section stands without a "Games" title. */
	longTitle: string;
	/** Heading in menus. */
	title: string;
}[] = [
	{
		games: ["cs2", "css", "cs16", "czero", "insurgency", "doi"],
		id: "shooters",
		longTitle: "Shooter games",
		title: "Shooters",
	},
	{
		games: ["tf2", "tf2c", "pf2", "tfc"],
		id: "fortress",
		longTitle: "Team Fortress games",
		title: "Fortress",
	},
	{
		games: ["dods", "dod", "ns2", "dystopia"],
		id: "team",
		longTitle: "Team shooters",
		title: "Team",
	},
	{
		games: ["arma-reforger", "harsh-doorstop", "nuclear-option", "aoc"],
		id: "warfare",
		longTitle: "Warfare games",
		title: "Warfare",
	},
	{
		games: [
			"quake-live",
			"openarena",
			"red-eclipse",
			"hl2dm",
			"dmc",
			"ricochet",
		],
		id: "arena",
		longTitle: "Arena shooters",
		title: "Arena",
	},
	{
		games: ["xonotic", "urbanterror", "cs2d", "stickybots", "ns2-combat"],
		id: "fast",
		longTitle: "Fast shooters",
		title: "Fast",
	},
	{
		games: [
			"action-source",
			"jabroni-brawl",
			"warfork",
			"mcv",
			"chivalry",
			"base-defense",
		],
		id: "action",
		longTitle: "Action games",
		title: "Action",
	},
	{
		games: ["hldm", "hldms", "black-mesa", "opfor", "fof", "pvkii"],
		id: "classics",
		longTitle: "Classic games",
		title: "Classics",
	},
	{
		games: ["l4d2", "l4d", "kf2", "barotrauma", "svencoop", "bb2"],
		id: "co-op",
		longTitle: "Co-op games",
		title: "Co-op",
	},
	{
		games: [
			"rust",
			"valheim",
			"project-zomboid",
			"palworld",
			"7dtd",
			"unturned",
		],
		id: "survival",
		longTitle: "Survival games",
		title: "Survival",
	},
	{
		games: [
			"ark",
			"day-of-dragons",
			"vein",
			"rising-world",
			"vintage-story",
			"necesse",
		],
		id: "open-world",
		longTitle: "Open world games",
		title: "Open world",
	},
	{
		games: [
			"mta",
			"survive-the-nights",
			"veloren",
			"nwn",
			"tes3mp",
			"skyrim-together",
		],
		id: "worlds",
		longTitle: "Online worlds",
		title: "Worlds",
	},
	{
		games: [
			"minecraft-java",
			"minecraft-bedrock",
			"terraria",
			"satisfactory",
			"gmod",
			"core-keeper",
		],
		id: "sandbox",
		longTitle: "Sandbox games",
		title: "Sandbox",
	},
	{
		games: ["factorio", "mindustry", "avorion", "luanti"],
		id: "building",
		longTitle: "Building games",
		title: "Building",
	},
	{
		games: ["openttd", "freeciv"],
		id: "strategy",
		longTitle: "Strategy games",
		title: "Strategy",
	},
	{
		games: ["iosoccer", "project-cars", "ddnet"],
		id: "sports",
		longTitle: "Sports and racing games",
		title: "Sports",
	},
];

export interface GameGroup {
	games: GameDefinition[];
	id: string;
	longTitle: string;
	title: string;
}

function resolve(): GameGroup[] {
	const byId = new Map(OFFERED_GAME_LIST.map((game) => [game.id, game]));
	const placed = new Set<string>();
	const groups: GameGroup[] = GROUPS.map((group) => ({
		games: group.games.flatMap((id) => {
			const game = byId.get(id);
			if (!game) {
				return [];
			}
			placed.add(id);
			return [game];
		}),
		id: group.id,
		longTitle: group.longTitle,
		title: group.title,
	})).filter((group) => group.games.length > 0);
	const rest = OFFERED_GAME_LIST.filter((game) => !placed.has(game.id));
	if (rest.length > 0) {
		groups.push({
			games: rest,
			id: "more",
			longTitle: "More games",
			title: "More games",
		});
	}
	return groups;
}

/** Game sections, in menu order. */
export const GAME_GROUPS: GameGroup[] = resolve();

/** Ids placed in a group by hand, for the test. */
export const GROUPED_GAME_IDS: GameId[] = GROUPS.flatMap(
	(group) => group.games
);
