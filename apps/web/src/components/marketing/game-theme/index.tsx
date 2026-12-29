import type { GameId } from "@alchemy/shared/games";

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
import { ARENA_THEMES } from "./groups/arena";
import { BATCH4_ARENA_THEMES } from "./groups/batch4-arena";
import { BATCH4_MILSIM_THEMES } from "./groups/batch4-milsim";
import { BATCH4_STRATEGY_THEMES } from "./groups/batch4-strategy";
import { BATCH4_WORLDS_THEMES } from "./groups/batch4-worlds";
import { BUILDER_THEMES } from "./groups/builder";
import { GOLDSRC_THEMES } from "./groups/goldsrc";
import { HALFLIFE_THEMES } from "./groups/halflife";
import { HORROR_THEMES } from "./groups/horror";
import { SOURCEMODS_THEMES } from "./groups/sourcemods";
import { SURVIVAL_THEMES } from "./groups/survival";
import { TACTICAL_THEMES } from "./groups/tactical";
import { IslandScene } from "./island-scene";
import { PixelScene } from "./pixel-scene";
import { SandboxScene } from "./sandbox-scene";
import { SuburbScene } from "./suburb-scene";
import type { GameTheme } from "./types";
import { WastelandScene } from "./wasteland-scene";

// themes/<id>.css load per page: see theme-style.tsx.
import "./game-fallback-fonts.css";
import "./game-theme.css";
import "./game-theme-games.css";
import "./game-theme-motion.css";

export type { GameTheme } from "./types";

/**
 * The look of each game's page: its colours and controls (game-theme.css and
 * themes/<id>.css, keyed by game id), its display face and its illustrated
 * scene. The game groups live in groups/; every offered game has an entry
 * (coverage.test.ts).
 */
export const GAME_THEMES: Partial<Record<GameId, GameTheme>> = {
	...ARENA_THEMES,
	...BATCH4_ARENA_THEMES,
	...BATCH4_MILSIM_THEMES,
	...BATCH4_STRATEGY_THEMES,
	...BATCH4_WORLDS_THEMES,
	...BUILDER_THEMES,
	...GOLDSRC_THEMES,
	...HALFLIFE_THEMES,
	...HORROR_THEMES,
	...SOURCEMODS_THEMES,
	...SURVIVAL_THEMES,
	...TACTICAL_THEMES,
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
