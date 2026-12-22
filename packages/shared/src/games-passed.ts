/**
 * The passed games: the one allow-list of the games customers can see and
 * create. A game is on it only after it booted and answered a real query
 * on the boot-test VM, twice (the game boot test).
 *
 * Every public games list reads it through `OFFERED_GAME_LIST` in
 * `./game-tier` (web, docs site, phone app, catalog API, shared Firewall,
 * golden image), and the API refuses to create a server for a game that
 * is not on it (`game_not_offered`). A game of the registry that is not on
 * it (a template still waiting for its boot test) exists only for the
 * tooling: it is never listed and never created.
 *
 * Adding a game: its definition or template first, then its id here, in
 * the order the games should be listed, and its line in `./offered-games`
 * (the short facts menus and the landing page use). Never remove an id while servers
 * of the game exist.
 */
export const PASSED_GAME_IDS = [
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
	"tf2c",
	"pf2",
	"ddnet",
] as const;
export type PassedGameId = (typeof PASSED_GAME_IDS)[number];

const PASSED: ReadonlySet<string> = new Set(PASSED_GAME_IDS);

/** Whether customers may see and create servers of the game `id`. */
export function isPassedGame(id: string): boolean {
	return PASSED.has(id);
}
