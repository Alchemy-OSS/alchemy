import {
	Bangers,
	Barlow_Condensed,
	League_Gothic,
	Pirata_One,
	Rye,
	Tektur,
} from "next/font/google";

import { ActionSourceScene } from "../scenes/action-source";
import { DystopiaScene } from "../scenes/dystopia";
import { FofScene } from "../scenes/fof";
import { IosoccerScene } from "../scenes/iosoccer";
import { JabroniBrawlScene } from "../scenes/jabroni-brawl";
import { PvkiiScene } from "../scenes/pvkii";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the Source mods and indies. Each page has its
 * own face: cut-cornered techno capitals for Dystopia, a tall condensed
 * poster face for Action: Source, comic lettering for Jabroni Brawl, a Wild
 * West poster face for Fistful of Frags, a pirate blackletter for Pirates,
 * Vikings and Knights II and slanted condensed kit numbers for IOSoccer.
 */

/** Cut-cornered techno capitals, like its hacked-in HUD, for Dystopia. */
const dystopiaFont = Tektur({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-dystopia",
	weight: ["700", "800"],
});

/** Tall condensed capitals, like an action film poster, for Action: Source. */
const actionSourceFont = League_Gothic({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-action-source",
	weight: "400",
});

/** Loud comic-book lettering for Jabroni Brawl: Episode 3. */
const jabroniBrawlFont = Bangers({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-jabroni-brawl",
	weight: "400",
});

/** A wanted-poster western face for Fistful of Frags. */
const fofFont = Rye({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-fof",
	weight: "400",
});

/** Rough pirate blackletter, like a treasure map, for PVKII. */
const pvkiiFont = Pirata_One({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-pvkii",
	weight: "400",
});

/** Heavy slanted condensed capitals, like a kit number, for IOSoccer. */
const iosoccerFont = Barlow_Condensed({
	display: "swap",
	preload: false,
	style: ["normal", "italic"],
	subsets: ["latin"],
	variable: "--font-game-iosoccer",
	weight: ["700", "800"],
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
	pvkii: {
		fontClass: pvkiiFont.variable,
		scene: () => <PvkiiScene />,
	},
};
