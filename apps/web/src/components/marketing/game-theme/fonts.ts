import {
	Alfa_Slab_One,
	Anton,
	Fredoka,
	Grenze_Gotisch,
	Jersey_20,
	Lilita_One,
	Oxanium,
	Permanent_Marker,
	Pixelify_Sans,
	Saira_Condensed,
	Stardos_Stencil,
} from "next/font/google";

/**
 * Display faces of the themed game pages. None is preloaded: a page only
 * downloads the one its theme uses.
 */

/** Blocky pixel face for the Minecraft pages. */
export const pixelFont = Pixelify_Sans({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback115"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-pixel",
});

/** Condensed, squared face for the Counter-Strike 2 page. */
export const tacticalFont = Saira_Condensed({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback75"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-tactical",
	weight: ["600", "700"],
});

/** Heavy poster face for the Team Fortress 2 page. */
export const posterFont = Anton({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback75"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-poster",
	weight: "400",
});

/** Soft, rounded face for the Garry's Mod page. */
export const sandboxFont = Fredoka({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-sandbox",
	weight: ["500", "600", "700"],
});

/** Marker handwriting, as scrawled on a safe-room wall, for Left 4 Dead 2. */
export const markerFont = Permanent_Marker({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback115"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-marker",
	weight: "400",
});

/** Crate stencil for the Rust page. */
export const stencilFont = Stardos_Stencil({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-stencil",
	weight: ["400", "700"],
});

/** Carved, broken-pen face for the Valheim page. */
export const sagaFont = Grenze_Gotisch({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback85"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-saga",
	weight: ["600", "700", "800"],
});

/** Round, bouncy face for the Palworld page. */
export const bouncyFont = Lilita_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-bouncy",
	weight: "400",
});

/** Small-pixel face for the Terraria page. */
export const spriteFont = Jersey_20({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback95"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-sprite",
	weight: "400",
});

/** Squared, engineered face for the Satisfactory page. */
export const factoryFont = Oxanium({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback105"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-factory",
	weight: ["600", "700", "800"],
});

/** Heavy slab, like an old county notice, for the Project Zomboid page. */
export const noticeFont = Alfa_Slab_One({
	adjustFontFallback: false,
	display: "swap",
	fallback: ["GameFallback125"],
	preload: false,
	subsets: ["latin"],
	variable: "--font-game-notice",
	weight: "400",
});
