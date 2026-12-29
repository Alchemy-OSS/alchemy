import {
	Germania_One,
	Graduate,
	Rajdhani,
	Russo_One,
	Squada_One,
	Tilt_Neon,
} from "next/font/google";

import { Cs16Scene } from "../scenes/cs16";
import { CzeroScene } from "../scenes/czero";
import { DmcScene } from "../scenes/dmc";
import { DodScene } from "../scenes/dod";
import { RicochetScene } from "../scenes/ricochet";
import { TfcScene } from "../scenes/tfc";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the GoldSrc classics: Counter-Strike 1.6 and
 * Condition Zero, Team Fortress Classic, Day of Defeat, Deathmatch Classic and
 * Ricochet. Each page has its own face, chosen to match the game's title
 * lettering and menus.
 */

/** Heavy, rounded-square capitals, like the old menu and HUD, for CS 1.6. */
const cs16Font = Russo_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-cs16",
	weight: "400",
});

/** Narrow, squared technical capitals for Condition Zero. */
const czeroFont = Rajdhani({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-czero",
	weight: ["600", "700"],
});

/** Blackletter with a hard, carved edge for Deathmatch Classic. */
const dmcFont = Germania_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-dmc",
	weight: "400",
});

/** Collegiate slab capitals, like 1940s service lettering, for DoD. */
const dodFont = Graduate({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-dod",
	weight: "400",
});

/** Rounded neon-tube lettering for Ricochet. */
const ricochetFont = Tilt_Neon({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-ricochet",
	weight: "400",
});

/** Square, blocky condensed capitals for Team Fortress Classic. */
const tfcFont = Squada_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback65"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-tfc",
	weight: "400",
});

export const GOLDSRC_THEMES: Record<string, GameTheme> = {
	cs16: {
		fontClass: cs16Font.variable,
		scene: () => <Cs16Scene />,
	},
	czero: {
		fontClass: czeroFont.variable,
		scene: () => <CzeroScene />,
	},
	dmc: {
		fontClass: dmcFont.variable,
		scene: () => <DmcScene />,
	},
	dod: {
		fontClass: dodFont.variable,
		scene: () => <DodScene />,
	},
	ricochet: {
		fontClass: ricochetFont.variable,
		scene: () => <RicochetScene />,
	},
	tfc: {
		fontClass: tfcFont.variable,
		scene: () => <TfcScene />,
	},
};
