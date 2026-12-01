/**
 * Country flags for the server regions, drawn as small SVGs.
 *
 * The regions carry emoji flags (`LocationInfo.flag`), but Windows draws
 * emoji flags as two letters ("FI"), so the site and the docs show these
 * instead. Every flag is drawn on the same 3:2 box with rounded corners and a
 * faint edge, so a white flag (Finland) still reads on a white page. Shapes
 * are simplified to stay clear at 14px high.
 */

const W = 30;
const H = 20;
const RADIUS = 2.5;

/** Points of a five-pointed star centred on (cx, cy). */
function star(cx: number, cy: number, outer: number): string {
	const inner = outer * 0.4;
	const points: string[] = [];
	for (let i = 0; i < 10; i += 1) {
		const r = i % 2 === 0 ? outer : inner;
		const angle = -Math.PI / 2 + (i * Math.PI) / 5;
		points.push(
			`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`
		);
	}
	return `<polygon fill="#fff" points="${points.join(" ")}"/>`;
}

function germany(): string {
	const third = H / 3;
	return [
		`<rect fill="#000" height="${third}" width="${W}"/>`,
		`<rect fill="#DD0000" height="${third}" width="${W}" y="${third}"/>`,
		`<rect fill="#FFCE00" height="${third}" width="${W}" y="${2 * third}"/>`,
	].join("");
}

function finland(): string {
	// The cross sits towards the hoist, as on the real flag (18:11 grid).
	return [
		`<rect fill="#fff" height="${H}" width="${W}"/>`,
		`<rect fill="#002F6C" height="${H}" width="5" x="8.3"/>`,
		`<rect fill="#002F6C" height="5.4" width="${W}" y="7.3"/>`,
	].join("");
}

function singapore(): string {
	const stars = [0, 1, 2, 3, 4].map((i) => {
		const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
		return star(
			11.4 + 2.1 * Math.cos(angle),
			5.2 + 2.1 * Math.sin(angle),
			0.75
		);
	});
	return [
		`<rect fill="#fff" height="${H}" width="${W}"/>`,
		`<rect fill="#EF3340" height="${H / 2}" width="${W}"/>`,
		// The crescent: a white disc with a red one laid over its right side.
		`<circle cx="7.4" cy="5.2" fill="#fff" r="3.7"/>`,
		`<circle cx="8.9" cy="5.2" fill="#EF3340" r="3.4"/>`,
		...stars,
	].join("");
}

function unitedStates(): string {
	const stripe = H / 13;
	const parts: string[] = [`<rect fill="#fff" height="${H}" width="${W}"/>`];
	for (let i = 0; i < 13; i += 2) {
		parts.push(
			`<rect fill="#B22234" height="${stripe.toFixed(3)}" width="${W}" y="${(i * stripe).toFixed(3)}"/>`
		);
	}
	const cantonH = 7 * stripe;
	parts.push(
		`<rect fill="#3C3B6E" height="${cantonH.toFixed(3)}" width="12"/>`
	);
	// Stars as a light grid of dots: 50 stars do not read at this size.
	for (let row = 0; row < 4; row += 1) {
		for (let col = 0; col < 5; col += 1) {
			parts.push(
				`<circle cx="${(1.4 + col * 2.3).toFixed(2)}" cy="${(1.5 + row * 2.6).toFixed(2)}" fill="#fff" r="0.5"/>`
			);
		}
	}
	return parts.join("");
}

const DRAW: Record<string, () => string> = {
	DE: germany,
	FI: finland,
	SG: singapore,
	US: unitedStates,
};

/** The two-letter country codes that have a drawn flag. */
export const FLAG_COUNTRY_CODES = Object.keys(DRAW);

/**
 * The two-letter country code of an emoji flag ("🇫🇮" is "FI"), or null when
 * the text is not one.
 */
export function countryCodeFromEmoji(flag: string): string | null {
	const letters = [...flag].map((char) => {
		const code = char.codePointAt(0) ?? 0;
		return code >= 0x1_f1_e6 && code <= 0x1_f1_ff
			? String.fromCharCode(code - 0x1_f1_e6 + 65)
			: null;
	});
	if (letters.length !== 2 || letters.some((letter) => letter === null)) {
		return null;
	}
	return letters.join("");
}

/** The flag as SVG markup, or null for a country without a drawn flag. */
export function countryFlagSvg(countryCode: string): string | null {
	const draw = DRAW[countryCode.toUpperCase()];
	if (!draw) {
		return null;
	}
	return [
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">`,
		`<clipPath id="r"><rect height="${H}" rx="${RADIUS}" width="${W}"/></clipPath>`,
		`<g clip-path="url(#r)">${draw()}</g>`,
		// A faint edge so white parts do not melt into a white page.
		`<rect fill="none" height="${H - 0.6}" rx="${RADIUS - 0.3}" stroke="#000" stroke-opacity="0.22" stroke-width="0.6" width="${W - 0.6}" x="0.3" y="0.3"/>`,
		"</svg>",
	].join("");
}

/** The flag as a data: URL for an <img>, or null when there is none. */
export function countryFlagDataUrl(countryCode: string): string | null {
	const svg = countryFlagSvg(countryCode);
	return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : null;
}
