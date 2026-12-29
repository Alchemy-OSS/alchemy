/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";

/**
 * Every offered game must ship with its own theme: no game page goes live in
 * the plain template. Read as text, because the theme modules load fonts and
 * CSS that only the Next build understands.
 */

const DIR = import.meta.dir;

function read(folder: string, extension: string): string {
	return readdirSync(join(DIR, folder))
		.filter((file) => file.endsWith(extension))
		.map((file) => readFileSync(join(DIR, folder, file), "utf8"))
		.join("\n");
}

const CSS = [read(".", ".css"), read("themes", ".css")].join("\n");
const REGISTRY = [
	readFileSync(join(DIR, "index.tsx"), "utf8"),
	read("groups", ".tsx"),
].join("\n");

const FONT_LOADERS =
	`${readFileSync(join(DIR, "fonts.ts"), "utf8")}\n${REGISTRY}`.match(
		/^(?:export )?const \w+ = \w+\(\{\n[\s\S]*?\n\}\);$/gm
	) ?? [];
const FALLBACK = /^\tfallback: \["(\w+)"\],$/m;

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

function escapeRegex(text: string): string {
	return text.replace(REGEX_SPECIAL, "\\$&");
}

describe("game page themes", () => {
	test("every offered game has a theme entry (face and scene)", () => {
		const missing = OFFERED_GAME_LIST.filter(
			(game) =>
				!new RegExp(`^\\t"?${escapeRegex(game.id)}"?: \\{$`, "m").test(REGISTRY)
		);
		expect(missing.map((game) => game.id)).toEqual([]);
	});

	test("every offered game has day and night colours for its page and card", () => {
		const missing = OFFERED_GAME_LIST.filter((game) =>
			[
				`html:has([data-game-page="${game.id}"])`,
				`html.dark:has([data-game-page="${game.id}"])`,
				`[data-game-card="${game.id}"]`,
				`.dark [data-game-card="${game.id}"]`,
			].some((selector) => !CSS.includes(selector))
		);
		expect(missing.map((game) => game.id)).toEqual([]);
	});

	test("every face names a fallback of its own width, so its page does not jump", () => {
		expect(FONT_LOADERS.length).toBeGreaterThan(0);
		const wrong = FONT_LOADERS.filter((loader) => {
			const name = FALLBACK.exec(loader)?.[1];
			return !(name && CSS.includes(`font-family: ${name};`));
		});
		expect(wrong).toEqual([]);
	});
});
