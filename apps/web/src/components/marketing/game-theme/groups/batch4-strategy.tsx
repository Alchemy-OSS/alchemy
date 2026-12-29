import {
	Alegreya_Sans_SC,
	Belleza,
	Paytone_One,
	Philosopher,
	Tenor_Sans,
} from "next/font/google";

import { FreecivScene } from "../scenes/freeciv";
import { NwnScene } from "../scenes/nwn";
import { OpenttdScene } from "../scenes/openttd";
import { SkyrimTogetherScene } from "../scenes/skyrim-together";
import { Tes3mpScene } from "../scenes/tes3mp";
import type { GameTheme } from "../types";

/**
 * Display faces of the strategy and role-playing group of batch 4. None is
 * preloaded: a page only downloads the one its theme uses.
 */

/** Chunky rounded capitals, like the OpenTTD title on its orange plate. */
const openttdFont = Paytone_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback115"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-openttd",
	weight: "400",
});

/** Bookish humanist small capitals, for a game about the history of civilization. */
const freecivFont = Alegreya_Sans_SC({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-freeciv",
	weight: ["700", "800"],
});

/** Flared, chiselled sans capitals, like the Neverwinter Nights title. */
const nwnFont = Philosopher({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-nwn",
	weight: "700",
});

/** Open, humanist upright sans, like the plain engraved lettering of the Morrowind menus. */
const tes3mpFont = Belleza({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-tes3mp",
	weight: "400",
});

/** Classical Roman-proportioned sans capitals, like the carved letters of the Skyrim title. */
const skyrimTogetherFont = Tenor_Sans({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback115"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-skyrim-together",
	weight: "400",
});

export const BATCH4_STRATEGY_THEMES: Record<string, GameTheme> = {
	freeciv: {
		fontClass: freecivFont.variable,
		scene: () => <FreecivScene />,
	},
	nwn: {
		fontClass: nwnFont.variable,
		scene: () => <NwnScene />,
	},
	openttd: {
		fontClass: openttdFont.variable,
		scene: () => <OpenttdScene />,
	},
	"skyrim-together": {
		fontClass: skyrimTogetherFont.variable,
		scene: () => <SkyrimTogetherScene />,
	},
	tes3mp: {
		fontClass: tes3mpFont.variable,
		scene: () => <Tes3mpScene />,
	},
};
