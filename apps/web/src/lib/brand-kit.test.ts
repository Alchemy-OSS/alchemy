/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { BRAND_MARK_ASLEEP_PATH, BRAND_MARK_PATH } from "@alchemy/shared/brand";

import {
	BRAND_COLORS,
	BRAND_KIT_ASSETS,
	BRAND_KIT_AVATAR,
	BRAND_KIT_PATH,
	BRAND_KIT_ZIP,
	BRAND_KIT_ZIP_BYTES,
	BRAND_WORDMARK_PATH,
	brandKitFile,
	brandKitFileNames,
	formatFileSize,
} from "./brand-kit";

/** `public/brand`, where the files of the kit live. */
const DIR = join(import.meta.dir, "../../public", BRAND_KIT_PATH);

const HEX_COLOR = /^#[0-9A-F]{6}$/;
const PNG_SIGNATURE = "89504e470d0a1a0a";
const SIGNATURE_BYTES = 8;
const WIDTH_OFFSET = 16;
const HEIGHT_OFFSET = 20;
const SQUARE = 1024;
const LOGO_WIDTH = 2088;
const LOGO_HEIGHT = 464;

function pngSize(name: string): { height: number; width: number } {
	const data = readFileSync(join(DIR, name));
	expect(data.subarray(0, SIGNATURE_BYTES).toString("hex")).toBe(PNG_SIGNATURE);
	return {
		height: data.readUInt32BE(HEIGHT_OFFSET),
		width: data.readUInt32BE(WIDTH_OFFSET),
	};
}

describe("the brand kit's files", () => {
	test("public/brand holds exactly the files the page offers", () => {
		expect(readdirSync(DIR).toSorted()).toEqual(brandKitFileNames().toSorted());
	});

	test("every SVG file is what the builder returns for the current mark", () => {
		for (const asset of BRAND_KIT_ASSETS) {
			const file = readFileSync(join(DIR, `${asset.file}.svg`), "utf8");
			expect(file).toBe(asset.svg);
		}
	});

	test("the files draw the mark of packages/shared, awake or asleep", () => {
		for (const asset of BRAND_KIT_ASSETS) {
			const asleep = asset.file.includes("asleep");
			expect(asset.svg.includes(BRAND_MARK_ASLEEP_PATH)).toBe(asleep);
			expect(asset.svg.includes(BRAND_MARK_PATH)).toBe(!asleep);
			expect(asset.svg.includes(BRAND_WORDMARK_PATH)).toBe(
				asset.file.includes("logo")
			);
		}
		expect(BRAND_KIT_AVATAR.svg).toContain(BRAND_MARK_PATH);
	});

	test("black files are black and white files are white, with no other colour", () => {
		for (const asset of BRAND_KIT_ASSETS) {
			const colors = new Set(asset.svg.match(/#[0-9a-f]{6}/g));
			if (asset.file.includes("icon")) {
				expect(colors).toEqual(new Set(["#000000", "#ffffff"]));
			} else {
				const own = asset.file.endsWith("white") ? "#ffffff" : "#000000";
				expect(colors).toEqual(new Set([own]));
			}
		}
	});

	test("every PNG is a picture of the right size", () => {
		for (const asset of BRAND_KIT_ASSETS) {
			const expected = asset.file.includes("logo")
				? { height: LOGO_HEIGHT, width: LOGO_WIDTH }
				: { height: SQUARE, width: SQUARE };
			expect(pngSize(`${asset.file}.png`)).toEqual(expected);
		}
		expect(pngSize(`${BRAND_KIT_AVATAR.file}.png`)).toEqual({
			height: SQUARE,
			width: SQUARE,
		});
	});

	test("the zip is the size the page states and names every file", () => {
		const zip = readFileSync(join(DIR, "alchemy-brand-kit.zip"));
		expect(zip.length).toBe(BRAND_KIT_ZIP_BYTES);
		const names = brandKitFileNames().filter((name) => !name.endsWith(".zip"));
		for (const name of [...names, "README.txt"]) {
			expect(zip.includes(name)).toBe(true);
		}
	});

	test("paths point into public/brand", () => {
		expect(brandKitFile("alchemy-mark-black", "svg")).toBe(
			"/brand/alchemy-mark-black.svg"
		);
		expect(BRAND_KIT_ZIP).toBe("/brand/alchemy-brand-kit.zip");
		expect(existsSync(join(DIR, "alchemy-brand-kit.zip"))).toBe(true);
	});
});

describe("the brand kit's page data", () => {
	test("tiles pair up: a black file for light, then its white twin for dark", () => {
		expect(BRAND_KIT_ASSETS.length % 2).toBe(0);
		for (const [index, asset] of BRAND_KIT_ASSETS.entries()) {
			expect(asset.tone).toBe(index % 2 === 0 ? "light" : "dark");
			expect(asset.file.endsWith(index % 2 === 0 ? "black" : "white")).toBe(
				true
			);
		}
	});

	test("colours are six-digit hex, dark to light", () => {
		for (const color of BRAND_COLORS) {
			expect(color.hex).toMatch(HEX_COLOR);
		}
		const values = BRAND_COLORS.map((color) =>
			Number.parseInt(color.hex.slice(1), 16)
		);
		expect(values).toEqual(values.toSorted((a, b) => a - b));
	});

	test("file sizes read in KB and MB", () => {
		expect(formatFileSize(100)).toBe("1 KB");
		expect(formatFileSize(64_512)).toBe("63 KB");
		expect(formatFileSize(1_572_864)).toBe("1.5 MB");
	});
});
