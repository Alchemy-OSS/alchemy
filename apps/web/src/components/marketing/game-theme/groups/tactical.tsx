import {
	Allerta_Stencil,
	Bowlby_One_SC,
	Saira_Stencil,
	Staatliches,
	Teko,
	Wallpoet,
} from "next/font/google";

import { BaseDefenseScene } from "../scenes/base-defense";
import { CssScene } from "../scenes/css";
import { DodsScene } from "../scenes/dods";
import { DoiScene } from "../scenes/doi";
import { InsurgencyScene } from "../scenes/insurgency";
import { McvScene } from "../scenes/mcv";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the tactical shooters. Each page has its own
 * face: the tall condensed capitals of the Counter-Strike: Source menus, the
 * blunt poster capitals of Insurgency and the stencils of the two Second World
 * War games.
 */

/** Tall, condensed capitals, like the Source menus, for Counter-Strike: Source. */
const cssFont = Teko({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback65"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-css",
	weight: ["500", "600"],
});

/** Blunt, square-cut poster capitals, like its wordmark, for Insurgency. */
const insurgencyFont = Staatliches({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback65"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-insurgency",
	weight: "400",
});

/** Narrow stencil, like the crate and ammunition markings of Day of Infamy. */
const doiFont = Allerta_Stencil({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-doi",
	weight: "400",
});

/** Wide stencil, like a painted vehicle number, for Day of Defeat: Source. */
const dodsFont = Saira_Stencil({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-dods",
	weight: "600",
});

/** Fat, rounded poster capitals, like its wordmark, for Military Conflict: Vietnam. */
const mcvFont = Bowlby_One_SC({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback115"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-mcv",
	weight: "400",
});

/** Square-cut, broken capitals, like a stencilled bunker sign, for Base Defense. */
const baseDefenseFont = Wallpoet({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback135"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-base-defense",
	weight: "400",
});

export const TACTICAL_THEMES: Record<string, GameTheme> = {
	"base-defense": {
		fontClass: baseDefenseFont.variable,
		scene: () => <BaseDefenseScene />,
	},
	css: {
		fontClass: cssFont.variable,
		scene: () => <CssScene />,
	},
	dods: {
		fontClass: dodsFont.variable,
		scene: () => <DodsScene />,
	},
	doi: {
		fontClass: doiFont.variable,
		scene: () => <DoiScene />,
	},
	insurgency: {
		fontClass: insurgencyFont.variable,
		scene: () => <InsurgencyScene />,
	},
	mcv: {
		fontClass: mcvFont.variable,
		scene: () => <McvScene />,
	},
};
