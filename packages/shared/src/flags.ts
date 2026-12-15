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
function star(cx: number, cy: number, outer: number, fill = "#fff"): string {
	const inner = outer * 0.4;
	const points: string[] = [];
	for (let i = 0; i < 10; i += 1) {
		const r = i % 2 === 0 ? outer : inner;
		const angle = -Math.PI / 2 + (i * Math.PI) / 5;
		points.push(
			`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`
		);
	}
	return `<polygon fill="${fill}" points="${points.join(" ")}"/>`;
}

/** Three equal horizontal bands, top to bottom. */
function bands(top: string, middle: string, bottom: string): string {
	const third = H / 3;
	return [
		`<rect fill="${top}" height="${third}" width="${W}"/>`,
		`<rect fill="${middle}" height="${third}" width="${W}" y="${third}"/>`,
		`<rect fill="${bottom}" height="${third}" width="${W}" y="${2 * third}"/>`,
	].join("");
}

function australia(): string {
	// The Union Jack in the canton, kept to its crosses at this size.
	return [
		`<rect fill="#012169" height="${H}" width="${W}"/>`,
		`<clipPath id="au"><rect height="10" width="15"/></clipPath>`,
		`<g clip-path="url(#au)">`,
		`<path d="M0,0L15,10M15,0L0,10" stroke="#fff" stroke-width="2"/>`,
		`<path d="M0,0L15,10M15,0L0,10" stroke="#C8102E" stroke-width="0.8"/>`,
		`<path d="M7.5,0V10M0,5H15" stroke="#fff" stroke-width="3"/>`,
		`<path d="M7.5,0V10M0,5H15" stroke="#C8102E" stroke-width="1.6"/>`,
		"</g>",
		// The Commonwealth Star and the Southern Cross.
		star(7.5, 15, 2.6),
		star(22.5, 16.4, 1.3),
		star(19.2, 8.6, 1.2),
		star(22.5, 3.8, 1.2),
		star(25.6, 7.6, 1.2),
		star(23.8, 10.6, 0.7),
	].join("");
}

function hongKong(): string {
	// The bauhinia as five white petals round the centre.
	const petals = [0, 1, 2, 3, 4].map(
		(i) =>
			`<ellipse cx="15" cy="6.9" fill="#fff" rx="1.7" ry="3.1" transform="rotate(${i * 72} 15 10)"/>`
	);
	return [`<rect fill="#DE2910" height="${H}" width="${W}"/>`, ...petals].join(
		""
	);
}

function india(): string {
	return [
		bands("#FF9933", "#fff", "#138808"),
		// The Ashoka Chakra, as a ring with its hub.
		`<circle cx="15" cy="10" fill="none" r="2.6" stroke="#000080" stroke-width="0.7"/>`,
		`<circle cx="15" cy="10" fill="#000080" r="0.7"/>`,
	].join("");
}

function indonesia(): string {
	return [
		`<rect fill="#fff" height="${H}" width="${W}"/>`,
		`<rect fill="#CE1126" height="${H / 2}" width="${W}"/>`,
	].join("");
}

function japan(): string {
	return [
		`<rect fill="#fff" height="${H}" width="${W}"/>`,
		`<circle cx="15" cy="10" fill="#BC002D" r="6"/>`,
	].join("");
}

function malaysia(): string {
	const stripe = H / 14;
	const parts: string[] = [`<rect fill="#fff" height="${H}" width="${W}"/>`];
	for (let i = 0; i < 14; i += 2) {
		parts.push(
			`<rect fill="#CC0001" height="${stripe.toFixed(3)}" width="${W}" y="${(i * stripe).toFixed(3)}"/>`
		);
	}
	const cantonH = 8 * stripe;
	parts.push(
		`<rect fill="#010066" height="${cantonH.toFixed(3)}" width="${W / 2}"/>`,
		// The crescent: a yellow disc with a blue one laid over its right side.
		`<circle cx="5.6" cy="${(cantonH / 2).toFixed(2)}" fill="#FC0" r="3.7"/>`,
		`<circle cx="6.7" cy="${(cantonH / 2).toFixed(2)}" fill="#010066" r="3.1"/>`,
		star(10.8, cantonH / 2, 2.3, "#FC0")
	);
	return parts.join("");
}

function netherlands(): string {
	return bands("#AE1C28", "#fff", "#21468B");
}

function sweden(): string {
	// The cross sits towards the hoist, as on the real flag (16:10 grid).
	return [
		`<rect fill="#006AA7" height="${H}" width="${W}"/>`,
		`<rect fill="#FECC00" height="${H}" width="4" x="9.4"/>`,
		`<rect fill="#FECC00" height="4" width="${W}" y="8"/>`,
	].join("");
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
	AU: australia,
	DE: germany,
	FI: finland,
	HK: hongKong,
	ID: indonesia,
	IN: india,
	JP: japan,
	MY: malaysia,
	NL: netherlands,
	SE: sweden,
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
