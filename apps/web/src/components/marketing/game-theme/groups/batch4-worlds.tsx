import {
	Changa_One,
	Sedgwick_Ave_Display,
	Unbounded,
	Uncial_Antiqua,
} from "next/font/google";

import { MtaScene } from "../scenes/mta";
import { ProjectCarsScene } from "../scenes/project-cars";
import { SurviveTheNightsScene } from "../scenes/survive-the-nights";
import { VelorenScene } from "../scenes/veloren";
import type { GameTheme } from "../types";

/**
 * Display faces of the batch 4 worlds group. None is preloaded: a page only
 * downloads the one its theme uses.
 */

/** Wide, heavy motorsport capitals, like the broad CARS of the Project CARS title. */
const projectCarsFont = Unbounded({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback135"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-project-cars",
	weight: "700",
});

/** A fat, rounded poster face in the spirit of San Andreas street signage. */
const mtaFont = Changa_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-mta",
	weight: "400",
});

/** Rounded fantasy uncials, like the carved capitals of the Veloren wordmark. */
const velorenFont = Uncial_Antiqua({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback125"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-veloren",
	weight: "400",
});

/** A ragged marker scrawl, like the brushed Survive the Nights logo. */
const surviveTheNightsFont = Sedgwick_Ave_Display({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-survive-the-nights",
	weight: "400",
});

export const BATCH4_WORLDS_THEMES: Record<string, GameTheme> = {
	mta: {
		fontClass: mtaFont.variable,
		scene: () => <MtaScene />,
	},
	"project-cars": {
		fontClass: projectCarsFont.variable,
		scene: () => <ProjectCarsScene />,
	},
	"survive-the-nights": {
		fontClass: surviveTheNightsFont.variable,
		scene: () => <SurviveTheNightsScene />,
	},
	veloren: {
		fontClass: velorenFont.variable,
		scene: () => <VelorenScene />,
	},
};
