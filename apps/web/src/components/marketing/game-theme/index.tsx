import type { GameId } from "@alchemy/shared/games";
import type { ReactNode } from "react";

import { BadlandsScene } from "./badlands-scene";
import { BayouScene } from "./bayou-scene";
import { CavernScene } from "./cavern-scene";
import { DustScene } from "./dust-scene";
import { FactoryScene } from "./factory-scene";
import { FjordScene } from "./fjord-scene";
import {
	bouncyFont,
	factoryFont,
	markerFont,
	noticeFont,
	pixelFont,
	posterFont,
	sagaFont,
	sandboxFont,
	spriteFont,
	stencilFont,
	tacticalFont,
} from "./fonts";
import { IslandScene } from "./island-scene";
import { PixelScene } from "./pixel-scene";
import { SandboxScene } from "./sandbox-scene";
import { SuburbScene } from "./suburb-scene";
import { WastelandScene } from "./wasteland-scene";

import "./game-theme.css";
import "./themes/gmod.css";
import "./themes/l4d2.css";
import "./themes/palworld.css";
import "./themes/project-zomboid.css";
import "./themes/rust.css";
import "./themes/satisfactory.css";
import "./themes/terraria.css";
import "./themes/valheim.css";
import "./game-theme-games.css";
import "./game-theme-motion.css";

export interface GameTheme {
	/** Class that makes the theme's display face available as a CSS variable. */
	fontClass: string;
	/** The illustrated backdrop of the first screen. */
	scene: () => ReactNode;
}

/**
 * Games whose theme is drawn here. The ids of the eight newer games are
 * spelled out, so their themes can land before or after the games themselves.
 */
export type ThemedGameId =
	| GameId
	| "gmod"
	| "l4d2"
	| "palworld"
	| "project-zomboid"
	| "rust"
	| "satisfactory"
	| "terraria"
	| "valheim";

/**
 * The look of each game's page: its colours and controls (game-theme.css and
 * themes/<id>.css, keyed by game id), its display face and its illustrated
 * scene. A game without an entry keeps the site's plain look, so a new game
 * works before its theme is drawn.
 */
export const GAME_THEMES: Partial<Record<ThemedGameId, GameTheme>> = {
	cs2: {
		fontClass: tacticalFont.variable,
		scene: () => <DustScene />,
	},
	gmod: {
		fontClass: sandboxFont.variable,
		scene: () => <SandboxScene />,
	},
	l4d2: {
		fontClass: markerFont.variable,
		scene: () => <BayouScene />,
	},
	"minecraft-bedrock": {
		fontClass: pixelFont.variable,
		scene: () => <PixelScene biome="ocean" />,
	},
	"minecraft-java": {
		fontClass: pixelFont.variable,
		scene: () => <PixelScene biome="forest" />,
	},
	palworld: {
		fontClass: bouncyFont.variable,
		scene: () => <IslandScene />,
	},
	"project-zomboid": {
		fontClass: noticeFont.variable,
		scene: () => <SuburbScene />,
	},
	rust: {
		fontClass: stencilFont.variable,
		scene: () => <WastelandScene />,
	},
	satisfactory: {
		fontClass: factoryFont.variable,
		scene: () => <FactoryScene />,
	},
	terraria: {
		fontClass: spriteFont.variable,
		scene: () => <CavernScene />,
	},
	tf2: {
		fontClass: posterFont.variable,
		scene: () => <BadlandsScene />,
	},
	valheim: {
		fontClass: sagaFont.variable,
		scene: () => <FjordScene />,
	},
};
