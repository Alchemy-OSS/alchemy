import {
	Alegreya_SC,
	Cinzel_Decorative,
	Marcellus_SC,
	Metamorphous,
	Paytone_One,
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
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-openttd",
	weight: "400",
});

/** A bookish small-caps serif, for a game about the history of civilization. */
const freecivFont = Alegreya_SC({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-freeciv",
	weight: ["700", "800"],
});

/** Engraved capitals with flared swash forms, like the Neverwinter Nights title. */
const nwnFont = Cinzel_Decorative({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-nwn",
	weight: ["700", "900"],
});

/** An angular calligraphic serif, like the old book hand of Morrowind's menus. */
const tes3mpFont = Metamorphous({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-tes3mp",
	weight: "400",
});

/** Flared Roman capitals, like the carved letters of the Skyrim title. */
const skyrimTogetherFont = Marcellus_SC({
	display: "swap",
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
