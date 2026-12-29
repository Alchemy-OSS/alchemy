import {
	Cinzel,
	Jersey_10,
	Julius_Sans_One,
	Quicksand,
	Titillium_Web,
} from "next/font/google";

import { ChivalryScene } from "../scenes/chivalry";
import { FactorioScene } from "../scenes/factorio";
import { LuantiScene } from "../scenes/luanti";
import { MindustryScene } from "../scenes/mindustry";
import { VeinScene } from "../scenes/vein";
import type { GameTheme } from "../types";

/**
 * Display faces of the builder group. None is preloaded: a page only
 * downloads the one its theme uses.
 */

/** Squared, technical sans capitals, like the Factorio title and menus. */
const factorioFont = Titillium_Web({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-factorio",
	weight: ["600", "700"],
});

/** Blocky pixel capitals, like the Mindustry title. */
const mindustryFont = Jersey_10({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback65"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-mindustry",
	weight: "400",
});

/** Soft, rounded geometric letters, like the friendly Luanti wordmark. */
const luantiFont = Quicksand({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-luanti",
	weight: ["600", "700"],
});

/** Carved Roman capitals, like the Chivalry title. */
const chivalryFont = Cinzel({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback125"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-chivalry",
	weight: ["700", "800"],
});

/** Wide, thin-stroked capitals, like the quiet Vein title. */
const veinFont = Julius_Sans_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-vein",
	weight: "400",
});

export const BUILDER_THEMES: Record<string, GameTheme> = {
	chivalry: {
		fontClass: chivalryFont.variable,
		scene: () => <ChivalryScene />,
	},
	factorio: {
		fontClass: factorioFont.variable,
		scene: () => <FactorioScene />,
	},
	luanti: {
		fontClass: luantiFont.variable,
		scene: () => <LuantiScene />,
	},
	mindustry: {
		fontClass: mindustryFont.variable,
		scene: () => <MindustryScene />,
	},
	vein: {
		fontClass: veinFont.variable,
		scene: () => <VeinScene />,
	},
};
