import {
	Almendra,
	Bebas_Neue,
	Josefin_Sans,
	Rubik_Dirt,
	Silkscreen,
	Tiny5,
} from "next/font/google";

import { ArkScene } from "../scenes/ark";
import { CoreKeeperScene } from "../scenes/core-keeper";
import { DayOfDragonsScene } from "../scenes/day-of-dragons";
import { NecesseScene } from "../scenes/necesse";
import { RisingWorldScene } from "../scenes/rising-world";
import { VintageStoryScene } from "../scenes/vintage-story";
import type { GameTheme } from "../types";

/**
 * Display faces of the survival group. None is preloaded: a page only
 * downloads the one its theme uses.
 */

/** Light, wide-set geometric capitals, like the spaced letters of the ARK title. */
const arkFont = Josefin_Sans({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-ark",
	weight: ["600", "700"],
});

/** Tall condensed capitals, like the Day of Dragons title. */
const dayOfDragonsFont = Bebas_Neue({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback65"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-day-of-dragons",
	weight: "400",
});

/** Heavy letters with chipped, stony edges, like the Rising World title. */
const risingWorldFont = Rubik_Dirt({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-rising-world",
	weight: "400",
});

/** Flared, pen-drawn letters, like the Vintage Story title. */
const vintageStoryFont = Almendra({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-vintage-story",
	weight: ["400", "700"],
});

/** Chunky block pixels, like the Necesse title. */
const necesseFont = Silkscreen({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback170"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-necesse",
	weight: ["400", "700"],
});

/** Small hand-set pixels, like the Core Keeper title. */
const coreKeeperFont = Tiny5({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-core-keeper",
	weight: "400",
});

export const SURVIVAL_THEMES: Record<string, GameTheme> = {
	ark: {
		fontClass: arkFont.variable,
		scene: () => <ArkScene />,
	},
	"core-keeper": {
		fontClass: coreKeeperFont.variable,
		scene: () => <CoreKeeperScene />,
	},
	"day-of-dragons": {
		fontClass: dayOfDragonsFont.variable,
		scene: () => <DayOfDragonsScene />,
	},
	necesse: {
		fontClass: necesseFont.variable,
		scene: () => <NecesseScene />,
	},
	"rising-world": {
		fontClass: risingWorldFont.variable,
		scene: () => <RisingWorldScene />,
	},
	"vintage-story": {
		fontClass: vintageStoryFont.variable,
		scene: () => <VintageStoryScene />,
	},
};
