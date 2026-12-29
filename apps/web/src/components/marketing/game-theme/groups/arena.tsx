import {
	Audiowide,
	Bungee,
	Exo_2,
	Khand,
	Metal_Mania,
	Orbitron,
} from "next/font/google";

import { AvorionScene } from "../scenes/avorion";
import { Ns2Scene } from "../scenes/ns2";
import { OpenArenaScene } from "../scenes/openarena";
import { QuakeLiveScene } from "../scenes/quake-live";
import { RedEclipseScene } from "../scenes/red-eclipse";
import { WarforkScene } from "../scenes/warfork";
import type { GameTheme } from "../types";

/**
 * Display faces and scenes of the arena shooters. Each page has its own face:
 * the tall squared capitals of Quake Live's menus, the spiked metal lettering
 * of OpenArena, the rounded wide techno capitals of Red Eclipse, the
 * chunky cartoon block letters of Warfork, the squared station capitals of
 * Natural Selection 2 and the heavy angular sci-fi face of Avorion.
 */

/** Tall, squared condensed capitals, like the Quake Live menus. */
const quakeLiveFont = Khand({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback75"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-quake-live",
	weight: ["600", "700"],
});

/** Spiked heavy-metal lettering for OpenArena's gothic halls. */
const openArenaFont = Metal_Mania({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-openarena",
	weight: "400",
});

/** Wide, rounded techno capitals, like the Red Eclipse title. */
const redEclipseFont = Audiowide({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback125"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-red-eclipse",
	weight: "400",
});

/** Chunky cartoon block capitals for Warfork's cel-shaded look. */
const warforkFont = Bungee({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-warfork",
	weight: "400",
});

/** Squared, wide sci-fi capitals, like the NS2 marine HUD. */
const ns2Font = Orbitron({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback125"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-ns2",
	weight: ["700", "800"],
});

/** Heavy, angular sci-fi lettering for Avorion's block-built ships. */
const avorionFont = Exo_2({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-avorion",
	weight: ["700", "800"],
});

export const ARENA_THEMES: Record<string, GameTheme> = {
	avorion: {
		fontClass: avorionFont.variable,
		scene: () => <AvorionScene />,
	},
	ns2: {
		fontClass: ns2Font.variable,
		scene: () => <Ns2Scene />,
	},
	openarena: {
		fontClass: openArenaFont.variable,
		scene: () => <OpenArenaScene />,
	},
	"quake-live": {
		fontClass: quakeLiveFont.variable,
		scene: () => <QuakeLiveScene />,
	},
	"red-eclipse": {
		fontClass: redEclipseFont.variable,
		scene: () => <RedEclipseScene />,
	},
	warfork: {
		fontClass: warforkFont.variable,
		scene: () => <WarforkScene />,
	},
};
