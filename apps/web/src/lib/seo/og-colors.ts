import type { GameId } from "@alchemy/shared/games";

/**
 * Dark-mode colours of each game page theme: background, foreground, accent
 * and muted text, copied from `--background`, `--foreground`, `--primary` and
 * `--muted-foreground` under `html.dark:has([data-game-page="<id>"])` in
 * `components/marketing/game-theme`. CSS cannot be read by the image renderer,
 * so the values live here too; a test fails when the two drift.
 */
export const GAME_OG_PALETTES: Partial<
	Record<GameId, readonly [string, string, string, string]>
> = {
	cs2: ["#0a111c", "#e7ecf3", "#f0a934", "#95a2b7"],
	gmod: ["#071224", "#e6f0fb", "#4aa8ff", "#93a8c2"],
	l4d2: ["#0b100b", "#e6ecd6", "#a6d92c", "#9fae8c"],
	"minecraft-bedrock": ["#07161a", "#dff1f1", "#48d2ca", "#93b3b5"],
	"minecraft-java": ["#0d120b", "#e8efdd", "#77c247", "#a3b092"],
	palworld: ["#0a181c", "#e9f4f1", "#4fd2c4", "#98b6b5"],
	"project-zomboid": ["#101417", "#ebe6da", "#7dbcb3", "#a9a596"],
	rust: ["#15120f", "#efe6d8", "#e0603a", "#b3a797"],
	satisfactory: ["#0a1416", "#e2eeea", "#ff8a2b", "#98afaa"],
	terraria: ["#0a0f1d", "#e6ecf6", "#f0a13a", "#9eabc1"],
	tf2: ["#27221f", "#efe2c6", "#cf6a32", "#b5a58a"],
	valheim: ["#0b161f", "#e6edf0", "#e0aa3e", "#93a8b5"],
};
