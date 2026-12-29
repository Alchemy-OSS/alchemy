import {
	Baloo_2,
	Big_Shoulders,
	Chakra_Petch,
	Fjalla_One,
	Passion_One,
	Rubik_Distressed,
} from "next/font/google";

import { SevenDaysScene } from "../scenes/7dtd";
import { BarotraumaScene } from "../scenes/barotrauma";
import { Bb2Scene } from "../scenes/bb2";
import { Kf2Scene } from "../scenes/kf2";
import { L4dScene } from "../scenes/l4d";
import { UnturnedScene } from "../scenes/unturned";
import type { GameTheme } from "../types";

/**
 * Display faces of the horror group. None is preloaded: a page only
 * downloads the one its theme uses.
 */

/** Tall, tight poster capitals, like the Left 4 Dead title and its film-poster credits. */
const l4dFont = Fjalla_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback75"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-l4d",
	weight: "400",
});

/** Black, narrow industrial capitals, like the stamped Killing Floor 2 title. */
const kf2Font = Big_Shoulders({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback75"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-kf2",
	weight: "900",
});

/** Heavy capitals worn through with grime, like the scuffed BrainBread 2 title. */
const bb2Font = Rubik_Distressed({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-bb2",
	weight: "400",
});

/** Fat rounded capitals with a heavy bite, like the 7 Days to Die title. */
const sevenDaysFont = Passion_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-7dtd",
	weight: "700",
});

/** Round, soft-cornered heavy letters, like the friendly Unturned title. */
const unturnedFont = Baloo_2({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-unturned",
	weight: "800",
});

/** Squared technical capitals, like the console lettering of Barotrauma. */
const barotraumaFont = Chakra_Petch({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-barotrauma",
	weight: "700",
});

export const HORROR_THEMES: Record<string, GameTheme> = {
	"7dtd": {
		fontClass: sevenDaysFont.variable,
		scene: () => <SevenDaysScene />,
	},
	barotrauma: {
		fontClass: barotraumaFont.variable,
		scene: () => <BarotraumaScene />,
	},
	bb2: {
		fontClass: bb2Font.variable,
		scene: () => <Bb2Scene />,
	},
	kf2: {
		fontClass: kf2Font.variable,
		scene: () => <Kf2Scene />,
	},
	l4d: {
		fontClass: l4dFont.variable,
		scene: () => <L4dScene />,
	},
	unturned: {
		fontClass: unturnedFont.variable,
		scene: () => <UnturnedScene />,
	},
};
