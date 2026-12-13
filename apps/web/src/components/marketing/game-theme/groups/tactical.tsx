import {
	Allerta_Stencil,
	Saira_Stencil_One,
	Staatliches,
	Teko,
} from "next/font/google";

import { CssScene } from "../scenes/css";
import { DodsScene } from "../scenes/dods";
import { DoiScene } from "../scenes/doi";
import { InsurgencyScene } from "../scenes/insurgency";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the tactical shooters. Each page has its own
 * face: the tall condensed capitals of the Counter-Strike: Source menus, the
 * blunt poster capitals of Insurgency and the stencils of the two Second World
 * War games.
 */

/** Tall, condensed capitals, like the Source menus, for Counter-Strike: Source. */
const cssFont = Teko({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-css",
	weight: ["500", "600"],
});

/** Blunt, square-cut poster capitals, like its wordmark, for Insurgency. */
const insurgencyFont = Staatliches({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-insurgency",
	weight: "400",
});

/** Narrow stencil, like the crate and ammunition markings of Day of Infamy. */
const doiFont = Allerta_Stencil({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-doi",
	weight: "400",
});

/** Wide stencil, like a painted vehicle number, for Day of Defeat: Source. */
const dodsFont = Saira_Stencil_One({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-dods",
	weight: "400",
});

export const TACTICAL_THEMES: Record<string, GameTheme> = {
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
};
