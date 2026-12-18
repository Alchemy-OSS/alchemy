/**
 * Finds the file of the site's sans font (Geist, self-hosted by next/font
 * under a content-hashed name) so the offline worker can keep a copy and
 * the offline page renders in the same type as the rest of the site.
 */

export interface FontFaceInfo {
	/** The stylesheet's URL, for relative `src` URLs. */
	base: string;
	/** The rule's font-family, quotes and all. */
	family: string;
	/** The rule's src descriptor. */
	src: string;
}

/** The first family of a font-family list: `'Geist', 'Geist Fallback'` → `Geist`. */
export function firstFontFamily(value: string): string | null {
	const first = value
		.split(",")[0]
		?.trim()
		.replace(/^["']|["']$/g, "");
	return first ? first : null;
}

const WOFF2_URL = /url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/;

/** The absolute woff2 URL of `family`'s @font-face rule, or null. */
export function fontFileUrl(
	faces: Iterable<FontFaceInfo>,
	family: string
): string | null {
	for (const face of faces) {
		if (firstFontFamily(face.family) !== family) {
			continue;
		}
		const match = WOFF2_URL.exec(face.src);
		if (!match?.[1]) {
			continue;
		}
		try {
			return new URL(match[1], face.base).href;
		} catch {
			// A malformed URL: try the next rule.
		}
	}
	return null;
}

function* documentFontFaces(): Generator<FontFaceInfo> {
	for (const sheet of Array.from(document.styleSheets)) {
		let rules: CSSRuleList;
		try {
			rules = sheet.cssRules;
		} catch {
			// A cross-origin stylesheet: its rules are not readable.
			continue;
		}
		for (const rule of Array.from(rules)) {
			if (rule instanceof CSSFontFaceRule) {
				yield {
					base: sheet.href ?? document.baseURI,
					family: rule.style.getPropertyValue("font-family"),
					src: rule.style.getPropertyValue("src"),
				};
			}
		}
	}
}

/** The woff2 file behind `--font-geist-sans` on this page, or null. */
export function siteSansFontUrl(): string | null {
	const family = firstFontFamily(
		getComputedStyle(document.body).getPropertyValue("--font-geist-sans")
	);
	return family ? fontFileUrl(documentFontFaces(), family) : null;
}
