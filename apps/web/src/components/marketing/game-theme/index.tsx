import type { GameId } from "@alchemy/shared/games";
import type { ReactNode } from "react";

import { BadlandsScene } from "./badlands-scene";
import { DustScene } from "./dust-scene";
import { pixelFont, posterFont, tacticalFont } from "./fonts";
import { PixelScene } from "./pixel-scene";

import "./game-theme.css";
import "./game-theme-games.css";
import "./game-theme-motion.css";

export interface GameTheme {
	/** Class that makes the theme's display face available as a CSS variable. */
	fontClass: string;
	/** The illustrated backdrop of the first screen. */
	scene: () => ReactNode;
}

/**
 * The look of each game's page: its colours and controls (game-theme.css,
 * keyed by game id), its display face and its illustrated scene. A game
 * without an entry keeps the site's plain look, so a new game works before
 * its theme is drawn.
 */
export const GAME_THEMES: Partial<Record<GameId, GameTheme>> = {
	cs2: {
		fontClass: tacticalFont.variable,
		scene: () => <DustScene />,
	},
	"minecraft-bedrock": {
		fontClass: pixelFont.variable,
		scene: () => <PixelScene biome="ocean" />,
	},
	"minecraft-java": {
		fontClass: pixelFont.variable,
		scene: () => <PixelScene biome="forest" />,
	},
	tf2: {
		fontClass: posterFont.variable,
		scene: () => <BadlandsScene />,
	},
};
