import { HOSTED_GAME_LIST } from "./game-templates";
import type { GameDefinition, GameId } from "./games";

/**
 * The hosted games (`HOSTED_GAME_LIST`) sorted into a few short groups, so
 * the menus and the footer list them in sections instead of one long column.
 * Every hosted game sits in exactly one group (game-groups.test.ts checks
 * it); a game missing from these lists still shows, in a last "More games"
 * group, until it is placed.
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
		games: ["cs2", "tf2", "l4d2"],
		id: "shooters",
		longTitle: "Shooter games",
		title: "Shooters",
	},
	{
		games: ["rust", "valheim", "project-zomboid", "palworld"],
		id: "survival",
		longTitle: "Survival games",
		title: "Survival",
	},
	{
		games: [
			"minecraft-java",
			"minecraft-bedrock",
			"terraria",
			"satisfactory",
			"gmod",
		],
		id: "sandbox",
		longTitle: "Sandbox games",
		title: "Sandbox",
	},
];

export interface GameGroup {
	games: GameDefinition[];
	id: string;
	longTitle: string;
	title: string;
}

function resolve(): GameGroup[] {
	const byId = new Map(HOSTED_GAME_LIST.map((game) => [game.id, game]));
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
	const rest = HOSTED_GAME_LIST.filter((game) => !placed.has(game.id));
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
