import {
	Bakbak_One,
	Bruno_Ace_SC,
	Oswald,
	Quantico,
	Sarpanch,
	Sniglet,
} from "next/font/google";

import { Cs2dScene } from "../scenes/cs2d";
import { DdnetScene } from "../scenes/ddnet";
import { NuclearOptionScene } from "../scenes/nuclear-option";
import { StickyBotsScene } from "../scenes/stickybots";
import { UrbanTerrorScene } from "../scenes/urbanterror";
import { XonoticScene } from "../scenes/xonotic";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the fourth batch of arena and action games:
 * the wide extended techno capitals of Xonotic, the condensed action-poster
 * capitals of Urban Terror, the squared tactical capitals of CS2D, the
 * military aviation lettering of Nuclear Option and the stout toy-robot
 * letters of StickyBots.
 */

/** Wide, extended techno capitals, like the Xonotic logo. */
const xonoticFont = Bruno_Ace_SC({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback135"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-xonotic",
	weight: "400",
});

/** Tall condensed capitals of an action film poster for Urban Terror. */
const urbanTerrorFont = Oswald({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-urbanterror",
	weight: ["600", "700"],
});

/** Squared, sporty tactical capitals for CS2D. */
const cs2dFont = Sarpanch({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-cs2d",
	weight: ["700", "800"],
});

/** Round, chunky friendly letters, like DDNet's cartoon tile world. */
const ddnetFont = Sniglet({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback135"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-ddnet",
	weight: "800",
});

/** Squared military aviation lettering for Nuclear Option. */
const nuclearOptionFont = Quantico({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-nuclear-option",
	weight: "700",
});

/** Stout, rounded-square letters like a plastic toy robot, for StickyBots. */
const stickyBotsFont = Bakbak_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-stickybots",
	weight: "400",
});

export const BATCH4_ARENA_THEMES: Record<string, GameTheme> = {
	cs2d: {
		fontClass: cs2dFont.variable,
		scene: () => <Cs2dScene />,
	},
	ddnet: {
		fontClass: ddnetFont.variable,
		scene: () => <DdnetScene />,
	},
	"nuclear-option": {
		fontClass: nuclearOptionFont.variable,
		scene: () => <NuclearOptionScene />,
	},
	stickybots: {
		fontClass: stickyBotsFont.variable,
		scene: () => <StickyBotsScene />,
	},
	urbanterror: {
		fontClass: urbanTerrorFont.variable,
		scene: () => <UrbanTerrorScene />,
	},
	xonotic: {
		fontClass: xonoticFont.variable,
		scene: () => <XonoticScene />,
	},
};
