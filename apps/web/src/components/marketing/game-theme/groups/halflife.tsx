import {
	Black_Ops_One,
	Jura,
	Lexend_Zetta,
	Michroma,
	Montserrat,
	Syncopate,
} from "next/font/google";

import { BlackMesaScene } from "../scenes/black-mesa";
import { Hl2dmScene } from "../scenes/hl2dm";
import { HldmScene } from "../scenes/hldm";
import { HldmsScene } from "../scenes/hldms";
import { OpforScene } from "../scenes/opfor";
import { SvencoopScene } from "../scenes/svencoop";
import type { GameTheme } from "../types";

import "../themes/hldm.css";
import "../themes/hldms.css";
import "../themes/hl2dm.css";
import "../themes/black-mesa.css";
import "../themes/opfor.css";
import "../themes/svencoop.css";

/**
 * Display faces and scenes of the Half-Life games. Each page has its own face:
 * the 1998 wordmark's wide, thin capitals for Half-Life Deathmatch, the
 * extended Source subtitle for its remake, a Combine terminal face for Half-Life
 * 2, the clean geometric title of Black Mesa, a military stencil for Opposing
 * Force and the wide, rounded lower case of Sven Co-op.
 */

/** Wide, thin geometric capitals, like the 1998 title, for Half-Life Deathmatch. */
const hldmFont = Syncopate({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-hldm",
	weight: ["400", "700"],
});

/** Extended, squared sans, like the Source subtitle, for Half-Life Deathmatch: Source. */
const hldmsFont = Michroma({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-hldms",
	weight: "400",
});

/** Light technical face, like a Combine terminal, for Half-Life 2: Deathmatch. */
const hl2dmFont = Jura({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-hl2dm",
	weight: ["500", "600", "700"],
});

/** Clean geometric capitals, like its title, for Black Mesa. */
const blackMesaFont = Montserrat({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-black-mesa",
	weight: ["400", "500", "600"],
});

/** Heavy military stencil for Half-Life: Opposing Force. */
const opforFont = Black_Ops_One({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-opfor",
	weight: "400",
});

/** Wide, rounded lower case, like its title, for Sven Co-op. */
const svencoopFont = Lexend_Zetta({
	display: "swap",
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-svencoop",
	weight: ["400", "500", "600"],
});

export const HALFLIFE_THEMES: Record<string, GameTheme> = {
	"black-mesa": {
		fontClass: blackMesaFont.variable,
		scene: () => <BlackMesaScene />,
	},
	hl2dm: {
		fontClass: hl2dmFont.variable,
		scene: () => <Hl2dmScene />,
	},
	hldm: {
		fontClass: hldmFont.variable,
		scene: () => <HldmScene />,
	},
	hldms: {
		fontClass: hldmsFont.variable,
		scene: () => <HldmsScene />,
	},
	opfor: {
		fontClass: opforFont.variable,
		scene: () => <OpforScene />,
	},
	svencoop: {
		fontClass: svencoopFont.variable,
		scene: () => <SvencoopScene />,
	},
};
