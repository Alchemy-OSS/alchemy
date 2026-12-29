import {
	Bangers,
	Barlow_Condensed,
	League_Gothic,
	Pirata_One,
	Righteous,
	Rye,
	Stardos_Stencil,
	Tektur,
} from "next/font/google";

import { ActionSourceScene } from "../scenes/action-source";
import { DystopiaScene } from "../scenes/dystopia";
import { FofScene } from "../scenes/fof";
import { IosoccerScene } from "../scenes/iosoccer";
import { JabroniBrawlScene } from "../scenes/jabroni-brawl";
import { Pf2Scene } from "../scenes/pf2";
import { PvkiiScene } from "../scenes/pvkii";
import { Tf2cScene } from "../scenes/tf2c";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the Source mods and indies. Each page has its
 * own face: cut-cornered techno capitals for Dystopia, a tall condensed
 * poster face for Action: Source, comic lettering for Jabroni Brawl, a Wild
 * West poster face for Fistful of Frags, a pirate blackletter for Pirates,
 * Vikings and Knights II, slanted condensed kit numbers for IOSoccer, a
 * crate stencil for Pre-Fortress 2 and round 1960s poster letters for Team
 * Fortress 2 Classified.
 */

/** Cut-cornered techno capitals, like its hacked-in HUD, for Dystopia. */
const dystopiaFont = Tektur({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-dystopia",
	weight: ["700", "800"],
});

/** Tall condensed capitals, like an action film poster, for Action: Source. */
const actionSourceFont = League_Gothic({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback55"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-action-source",
	weight: "400",
});

/** Loud comic-book lettering for Jabroni Brawl: Episode 3. */
const jabroniBrawlFont = Bangers({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback75"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-jabroni-brawl",
	weight: "400",
});

/** A wanted-poster western face for Fistful of Frags. */
const fofFont = Rye({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback115"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-fof",
	weight: "400",
});

/** Rough pirate blackletter, like a treasure map, for PVKII. */
const pvkiiFont = Pirata_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-pvkii",
	weight: "400",
});

/** Heavy slanted condensed capitals, like a kit number, for IOSoccer. */
const iosoccerFont = Barlow_Condensed({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback75"],
	preload: false,
	style: ["normal", "italic"],
	subsets: ["latin"],
	variable: "--font-game-iosoccer",
	weight: ["700", "800"],
});

/** A crate stencil, like the markings of its early military look, for PF2. */
const pf2Font = Stardos_Stencil({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-pf2",
	weight: "700",
});

/** Round poster letters of the 1960s for Team Fortress 2 Classified. */
const tf2cFont = Righteous({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-tf2c",
	weight: "400",
});

export const SOURCEMODS_THEMES: Record<string, GameTheme> = {
	"action-source": {
		fontClass: actionSourceFont.variable,
		scene: () => <ActionSourceScene />,
	},
	dystopia: {
		fontClass: dystopiaFont.variable,
		scene: () => <DystopiaScene />,
	},
	fof: {
		fontClass: fofFont.variable,
		scene: () => <FofScene />,
	},
	iosoccer: {
		fontClass: iosoccerFont.variable,
		scene: () => <IosoccerScene />,
	},
	"jabroni-brawl": {
		fontClass: jabroniBrawlFont.variable,
		scene: () => <JabroniBrawlScene />,
	},
	pf2: {
		fontClass: pf2Font.variable,
		scene: () => <Pf2Scene />,
	},
	pvkii: {
		fontClass: pvkiiFont.variable,
		scene: () => <PvkiiScene />,
	},
	tf2c: {
		fontClass: tf2cFont.variable,
		scene: () => <Tf2cScene />,
	},
};
