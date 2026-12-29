import { Antonio, Kanit, Oswald, Sarpanch } from "next/font/google";

import { AocScene } from "../scenes/aoc";
import { ArmaReforgerScene } from "../scenes/arma-reforger";
import { HarshDoorstopScene } from "../scenes/harsh-doorstop";
import { Ns2CombatScene } from "../scenes/ns2-combat";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the military simulations and Age of Chivalry.
 * Each page has its own face: the angular capitals of the Arma menus, the
 * heavy condensed capitals of Harsh Doorstop, the fast slanted capitals of
 * NS2: Combat and tall chiselled condensed capitals for Age of Chivalry.
 */

/** Square-cut, angular capitals, like the Arma wordmark, for Arma Reforger. */
const armaReforgerFont = Sarpanch({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-arma-reforger",
	weight: ["700", "800"],
});

/** Heavy condensed capitals, like its title, for Operation: Harsh Doorstop. */
const harshDoorstopFont = Oswald({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-harsh-doorstop",
	weight: ["600", "700"],
});

/** Heavy, fast wide capitals, for the quick rounds of NS2: Combat. */
const ns2CombatFont = Kanit({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-ns2-combat",
	weight: ["700", "800"],
});

/** Tall, narrow upright sans capitals, like a chiselled heraldic banner, for Age of Chivalry. */
const aocFont = Antonio({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-aoc",
	weight: ["600", "700"],
});

export const BATCH4_MILSIM_THEMES: Record<string, GameTheme> = {
	aoc: {
		fontClass: aocFont.variable,
		scene: () => <AocScene />,
	},
	"arma-reforger": {
		fontClass: armaReforgerFont.variable,
		scene: () => <ArmaReforgerScene />,
	},
	"harsh-doorstop": {
		fontClass: harshDoorstopFont.variable,
		scene: () => <HarshDoorstopScene />,
	},
	"ns2-combat": {
		fontClass: ns2CombatFont.variable,
		scene: () => <Ns2CombatScene />,
	},
};
