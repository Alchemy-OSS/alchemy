import {
	BRAND_MARK_ASLEEP_PATH,
	BRAND_MARK_PATH,
	BRAND_MARK_VIEWBOX,
} from "@alchemy/shared/brand";

/**
 * The downloadable brand kit of the /brand page: the logo files in
 * `public/brand` and what the page says about them.
 *
 * The SVG files are exactly what the builders below return, and the PNG files
 * are pictures of them, so the kit follows the mark in
 * `packages/shared/src/brand.ts`. After a change to the mark or to this
 * file, rebuild the files (the generator is tools/alchemy_brand_kit.ts in
 * Designer's workspace) and update {@link BRAND_KIT_ZIP_BYTES};
 * `brand-kit.test.ts` fails until the files match again.
 */

/** Folder of the kit's files, from the site root. */
export const BRAND_KIT_PATH = "/brand";

/** Every file of the kit in one download. */
export const BRAND_KIT_ZIP = `${BRAND_KIT_PATH}/alchemy-brand-kit.zip`;
/** Size of the zip, shown beside the download button. */
export const BRAND_KIT_ZIP_BYTES = 126_971;

export const BRAND_BLACK = "#000000";
export const BRAND_WHITE = "#ffffff";

/**
 * "Alchemy" in Geist SemiBold as outlines, set the way the header sets it
 * (15px text with -0.02em tracking beside a 20px mark, 8px apart), in the
 * units of the mark. It sits to the right of the mark in
 * {@link BRAND_LOGO_VIEWBOX}.
 */
export const BRAND_WORDMARK_PATH =
	"M86.24 45.23L92.20 45.23L94.73 37.96L106.95 37.96L109.47 45.23L115.43 45.23L104.30 14.34L97.38 14.34M96.42 33.05L100.82 20.08L105.25 33.05M118.65 14.34L118.65 39.44C118.65 43.09 121 45.23 124.44 45.23L127.70 45.23L127.70 40.83L125.92 40.83C124.87 40.83 124.31 40.27 124.31 39.18L124.31 14.34M146.10 30.65L151.89 30.35C151.28 24.95 146.71 21.65 141.18 21.65C134.31 21.65 129.79 26.39 129.79 33.70C129.79 41.01 134.31 45.75 141.18 45.75C146.88 45.75 151.41 42.31 152.06 36.74L146.23 36.48C145.80 39.57 143.75 41.18 141.18 41.18C137.62 41.18 135.57 38.44 135.57 33.70C135.57 28.96 137.62 26.22 141.18 26.22C143.62 26.22 145.66 27.78 146.10 30.65M155.28 14.34L155.28 45.23L160.93 45.23L160.93 32.35C160.93 28.52 162.67 26.39 165.76 26.39C168.72 26.39 169.72 28.52 169.72 32.35L169.72 45.23L175.33 45.23L175.33 30.39C175.33 25.39 172.63 21.65 167.59 21.65C164.85 21.65 162.33 22.65 160.93 25.13L160.93 14.34M178.72 33.70C178.72 41.01 183.25 45.75 190.12 45.75C195.12 45.75 199.30 43.01 200.65 38.57L194.91 38.13C194.08 40.14 192.21 41.31 190.12 41.31C186.86 41.31 184.86 39.05 184.60 35.22L201 35.22L200.95 33.83C200.87 25.65 196.04 21.65 190.12 21.65C183.25 21.65 178.72 26.39 178.72 33.70M184.68 31.48C185.12 28.13 187.08 26.09 190.12 26.09C192.56 26.09 194.73 27.56 195.17 31.48M204.65 22.17L204.65 45.23L210.31 45.23L210.31 32.17C210.31 28.39 211.87 26.22 214.83 26.22C217.22 26.22 218.44 28.30 218.44 32.17L218.44 45.23L223.57 45.23L223.57 32.17C223.57 28.30 225.14 26.22 228.10 26.22C230.53 26.22 231.75 28.26 231.75 32.17L231.75 45.23L237.41 45.23L237.41 30.39C237.41 24.69 234.49 21.65 229.79 21.65C226.49 21.65 224.10 23.26 222.96 26.39C221.96 23.39 219.62 21.65 216.35 21.65C213.31 21.65 211 23.17 209.87 25.87L209.74 22.17M239.63 22.17L247.98 44.31L249.63 44.31L248.98 45.96C248.50 47.01 247.80 47.44 246.54 47.44L243.71 47.44L243.71 51.75L247.50 51.75C250.59 51.75 252.50 50.49 253.46 47.66L262.64 22.17L257.16 22.17L251.24 39.31L245.15 22.17";

/** View box of the logo: the mark and the wordmark side by side. */
export const BRAND_LOGO_VIEWBOX = "4 1 261 58";

const XMLNS = "http://www.w3.org/2000/svg";

/** The mark alone, in one colour. */
export function markSvg(options: { asleep?: boolean; color: string }): string {
	const path = options.asleep ? BRAND_MARK_ASLEEP_PATH : BRAND_MARK_PATH;
	return `<svg xmlns="${XMLNS}" viewBox="${BRAND_MARK_VIEWBOX}"><path fill="${options.color}" fill-rule="evenodd" d="${path}"/></svg>`;
}

/** The logo: the mark with the wordmark, in one colour. */
export function logoSvg(color: string): string {
	return `<svg xmlns="${XMLNS}" viewBox="${BRAND_LOGO_VIEWBOX}"><g fill="${color}"><path fill-rule="evenodd" d="${BRAND_MARK_PATH}"/><path d="${BRAND_WORDMARK_PATH}"/></g></svg>`;
}

/**
 * The app icon: the mark on a tile. `radius` is the corner of the 64 unit
 * tile; 0 is a full square for places that cut their own shape (profile
 * pictures).
 */
export function iconSvg(options: {
	mark: string;
	radius?: number;
	tile: string;
}): string {
	const radius = options.radius ?? ICON_RADIUS;
	const corner = radius > 0 ? ` rx="${radius}"` : "";
	return `<svg xmlns="${XMLNS}" viewBox="0 0 64 64"><rect width="64" height="64"${corner} fill="${options.tile}"/><g transform="translate(32 32.5) scale(0.8) translate(-32 -30)"><path fill="${options.mark}" fill-rule="evenodd" d="${BRAND_MARK_PATH}"/></g></svg>`;
}

/** Corner of the icon tile, as on the site's own icon (`app/icon.svg`). */
const ICON_RADIUS = 14;

/** The surface a file is made for: black art on light, white art on dark. */
export type BrandKitTone = "dark" | "light";

export interface BrandKitAsset {
	/** File name without its extension; `.svg` and `.png` both exist. */
	file: string;
	/** Width of the tile on the page's twelve column grid. */
	span: 3 | 6;
	/** The SVG file, word for word. */
	svg: string;
	title: string;
	tone: BrandKitTone;
}

export const BRAND_KIT_ASSETS: readonly BrandKitAsset[] = [
	{
		file: "alchemy-logo-black",
		span: 6,
		svg: logoSvg(BRAND_BLACK),
		title: "Logo",
		tone: "light",
	},
	{
		file: "alchemy-logo-white",
		span: 6,
		svg: logoSvg(BRAND_WHITE),
		title: "Logo, white",
		tone: "dark",
	},
	{
		file: "alchemy-mark-black",
		span: 3,
		svg: markSvg({ color: BRAND_BLACK }),
		title: "Mark",
		tone: "light",
	},
	{
		file: "alchemy-mark-white",
		span: 3,
		svg: markSvg({ color: BRAND_WHITE }),
		title: "Mark, white",
		tone: "dark",
	},
	{
		file: "alchemy-mark-asleep-black",
		span: 3,
		svg: markSvg({ asleep: true, color: BRAND_BLACK }),
		title: "Asleep",
		tone: "light",
	},
	{
		file: "alchemy-mark-asleep-white",
		span: 3,
		svg: markSvg({ asleep: true, color: BRAND_WHITE }),
		title: "Asleep, white",
		tone: "dark",
	},
	{
		file: "alchemy-icon-black",
		span: 3,
		svg: iconSvg({ mark: BRAND_WHITE, tile: BRAND_BLACK }),
		title: "App icon",
		tone: "light",
	},
	{
		file: "alchemy-icon-white",
		span: 3,
		svg: iconSvg({ mark: BRAND_BLACK, tile: BRAND_WHITE }),
		title: "App icon, white",
		tone: "dark",
	},
];

/** A square with no corners cut, for profile pictures. PNG only. */
export const BRAND_KIT_AVATAR = {
	file: "alchemy-avatar",
	svg: iconSvg({ mark: BRAND_WHITE, radius: 0, tile: BRAND_BLACK }),
	title: "Profile picture",
} as const;

/** Site path of one file of the kit. */
export function brandKitFile(file: string, extension: "png" | "svg"): string {
	return `${BRAND_KIT_PATH}/${file}.${extension}`;
}

/** Every file name in `public/brand`, the zip included. */
export function brandKitFileNames(): string[] {
	return [
		...BRAND_KIT_ASSETS.flatMap((asset) => [
			`${asset.file}.svg`,
			`${asset.file}.png`,
		]),
		`${BRAND_KIT_AVATAR.file}.png`,
		"alchemy-brand-kit.zip",
	];
}

export interface BrandColor {
	hex: string;
	name: string;
	/** Where the site uses it. */
	use: string;
}

/** The palette, dark to light: the theme tokens of `@alchemy/ui` as hex. */
export const BRAND_COLORS: readonly BrandColor[] = [
	{ hex: "#000000", name: "Black", use: "The logo, and the page in dark mode" },
	{ hex: "#0A0A0A", name: "Ink", use: "Text, buttons and dark surfaces" },
	{ hex: "#636363", name: "Grey", use: "Quiet text" },
	{ hex: "#F5F5F5", name: "Paper", use: "Light surfaces" },
	{
		hex: "#FFFFFF",
		name: "White",
		use: "The logo, and the page in light mode",
	},
];

/** "12 KB", "1.4 MB": a file size as the page shows it. */
export function formatFileSize(bytes: number): string {
	const KB = 1024;
	const MB = KB * KB;
	if (bytes >= MB) {
		return `${(bytes / MB).toFixed(1)} MB`;
	}
	return `${Math.max(1, Math.round(bytes / KB))} KB`;
}
