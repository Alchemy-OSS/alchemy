/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { GAME_THEME_CARD_CSS, GAME_THEME_PAGE_CSS } from "./theme-css";
import { cardCss, minifyCss, themeCss } from "./theme-css-source";

const DIR = import.meta.dir;
const THEME_CSS_IMPORT = /^import "\.\.?\/themes\/.+\.css";$/m;

describe("per-page theme CSS", () => {
	test("theme-css.ts matches themes/<id>.css (run theme-css-source.ts)", () => {
		const built = themeCss();
		expect(GAME_THEME_PAGE_CSS).toEqual(built.page);
		expect(GAME_THEME_CARD_CSS).toEqual(built.card);
	});

	test("no theme file is imported globally", () => {
		const modules = [
			readFileSync(join(DIR, "index.tsx"), "utf8"),
			...readdirSync(join(DIR, "groups")).map((file) =>
				readFileSync(join(DIR, "groups", file), "utf8")
			),
		];
		expect(modules.filter((source) => THEME_CSS_IMPORT.test(source))).toEqual(
			[]
		);
	});

	test("cards keep their colours, face and title style only", () => {
		const css = minifyCss(`
			html:has([data-game-page="x"]),
			[data-game-card="x"] { --primary: red; }
			[data-game-theme="x"] { --x-sky: blue; --game-display: var(--font-game-x), serif; }
			[data-game-theme="x"] .game-display { letter-spacing: 0.02em; }
			[data-game-theme="x"] .game-button { border-radius: 0; }
			@media (prefers-reduced-motion: no-preference) { .x { color: red; } }
		`);
		expect(cardCss("x", css)).toBe(
			'html:has([data-game-page="x"]),[data-game-card="x"]{--primary: red;}' +
				'[data-game-theme="x"]{--game-display: var(--font-game-x),serif}' +
				'[data-game-theme="x"] .game-display{letter-spacing: 0.02em;}'
		);
	});
});
