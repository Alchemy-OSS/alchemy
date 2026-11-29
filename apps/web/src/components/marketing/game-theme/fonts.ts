import { Anton, Pixelify_Sans, Saira_Condensed } from "next/font/google";

/**
 * Display faces of the themed game pages. None is preloaded: a page only
 * downloads the one its theme uses.
 */

/** Blocky pixel face for the Minecraft pages. */
export const pixelFont = Pixelify_Sans({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-pixel",
});

/** Condensed, squared face for the Counter-Strike 2 page. */
export const tacticalFont = Saira_Condensed({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-tactical",
	weight: ["600", "700"],
});

/** Heavy poster face for the Team Fortress 2 page. */
export const posterFont = Anton({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-poster",
	weight: "400",
});
