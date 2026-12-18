import { describe, expect, test } from "bun:test";

import {
	CatalogKindSchema,
	catalogFiles,
	catalogFor,
	catalogSize,
	catalogUrls,
	type SourceCatalogEntry,
} from "./source-mod-catalog";
import { SOURCE_MOD_CATALOG } from "./source-mod-catalog-data";
import {
	InstallSourcePluginInputSchema,
	isAllowedSourceModUrl,
	isSafeArchiveName,
	isSafePluginName,
	SourceModStateSchema,
	type SourceModTarget,
	sourceModTargetFor,
} from "./source-mods";

/**
 * The pinned catalog: every entry must be installable by the control
 * plane's own checks, so a typo in a hash, a name or a dependency fails
 * here and not on a customer's server.
 */

const SHA256 = /^[0-9a-f]{64}$/;
const GAMEDATA_FILE = /^[\w.+-]{1,120}\.txt$/;
const EXTENSION_FILE = /^[\w.+-]{1,120}\.ext\.so$/;
/** The largest download the panel should start for one entry. */
const MAX_ENTRY_BYTES = 100 * 1024 * 1024;
const MAX_DESCRIPTION = 260;
const TERMINAL_PUNCTUATION = /[.!)]$/;

function target(gameId: "cs2" | "l4d2" | "tf2"): SourceModTarget {
	const found = sourceModTargetFor(gameId);
	if (!found) {
		throw new Error(`${gameId} has no target`);
	}
	return found;
}

function byId(id: string): SourceCatalogEntry | undefined {
	return SOURCE_MOD_CATALOG.find((entry) => entry.id === id);
}

const entries = SOURCE_MOD_CATALOG.map((entry) => [entry.id, entry] as const);

describe("catalog entries", () => {
	test("ids are unique and accepted by the install route", () => {
		const ids = SOURCE_MOD_CATALOG.map((entry) => entry.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const id of ids) {
			expect(
				InstallSourcePluginInputSchema.safeParse({ catalogId: id }).success
			).toBe(true);
		}
	});

	test.each(entries)("%s is complete", (_id, entry) => {
		expect(CatalogKindSchema.safeParse(entry.kind).success).toBe(true);
		expect(entry.name.trim()).toBe(entry.name);
		expect(entry.name.length).toBeGreaterThan(0);
		expect(entry.description.length).toBeGreaterThan(20);
		expect(entry.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
		expect(entry.description).toMatch(TERMINAL_PUNCTUATION);
		expect(entry.homepage).toBe(`https://github.com/${entry.repo}`);
		// The version is kept in the install record, which caps its length.
		const record = { files: [], installedAt: 1, version: entry.version };
		expect(
			SourceModStateSchema.safeParse({
				packages: {},
				plugins: { [entry.id]: record },
				v: 1,
			}).success
		).toBe(true);
		expect(entry.version.length).toBeGreaterThan(0);
		expect(entry.tag.length).toBeGreaterThan(0);
	});

	test.each(entries)(
		"%s downloads only pinned, allowed files",
		(_id, entry) => {
			const files = catalogFiles(entry);
			expect(files.length).toBeGreaterThan(0);
			for (const file of files) {
				expect(file.sha256).toMatch(SHA256);
				expect(Number.isInteger(file.size) && file.size > 0).toBe(true);
				expect(file.url).toBe(
					`https://github.com/${entry.repo}/releases/download/${encodeURIComponent(entry.tag)}/${encodeURIComponent(file.name)}`
				);
				expect(isAllowedSourceModUrl(file.url)).toBe(true);
				if (file.dir === null) {
					expect(isSafeArchiveName(file.name)).toBe(true);
				} else if (file.dir === "plugins") {
					expect(isSafePluginName(file.name, entry.framework)).toBe(true);
				} else if (file.dir === "gamedata") {
					expect(file.name).toMatch(GAMEDATA_FILE);
				} else {
					expect(file.name).toMatch(EXTENSION_FILE);
				}
			}
			const names = files.map((file) => file.name);
			expect(new Set(names).size).toBe(names.length);
			expect(catalogSize(entry)).toBeLessThanOrEqual(MAX_ENTRY_BYTES);
		}
	);

	test.each(entries)(
		"%s only needs entries offered wherever it is",
		(_id, entry) => {
			for (const id of entry.requires) {
				const required = byId(id);
				expect(required).toBeDefined();
				expect(id).not.toBe(entry.id);
				expect(required?.framework).toBe(entry.framework);
				// What it needs has no needs of its own: one install round is enough.
				expect(required?.requires).toEqual([]);
				const games = required?.games ?? null;
				if (games !== null) {
					expect(entry.games).not.toBeNull();
					for (const game of entry.games ?? []) {
						expect(games).toContain(game);
					}
				}
			}
		}
	);

	test("no URL is shared by two entries", () => {
		const count = SOURCE_MOD_CATALOG.reduce(
			(sum, entry) => sum + catalogFiles(entry).length,
			0
		);
		expect(catalogUrls().size).toBe(count);
	});

	test("a release URL is allowed only for the pinned tag and file", () => {
		const ripext = byId("sm-ripext");
		const [file] = ripext ? catalogFiles(ripext) : [];
		expect(file).toBeDefined();
		const url = file?.url ?? "";
		expect(isAllowedSourceModUrl(url)).toBe(true);
		expect(isAllowedSourceModUrl(url.replace("1.3.2/", "1.3.1/"))).toBe(false);
		expect(
			isAllowedSourceModUrl(url.replace("-linux.zip", "-windows.zip"))
		).toBe(false);
	});
});

describe("catalog per game", () => {
	test("TF2 is offered every SourceMod entry", () => {
		expect(catalogFor("tf2", target("tf2"))).toEqual([...SOURCE_MOD_CATALOG]);
	});

	test("Left 4 Dead 2 is offered only the entries for every game", () => {
		const ids = catalogFor("l4d2", target("l4d2")).map((entry) => entry.id);
		expect(ids.length).toBeGreaterThan(0);
		for (const id of ids) {
			expect(byId(id)?.games).toBeNull();
		}
		expect(ids).not.toContain("tf2-comp-fixes");
	});

	test("CS2 runs CounterStrikeSharp, which has no catalog", () => {
		expect(catalogFor("cs2", target("cs2"))).toEqual([]);
	});

	test("a catalog can be passed in (for tests of the installer)", () => {
		const [first] = SOURCE_MOD_CATALOG;
		const only = first ? [first] : [];
		expect(catalogFor("tf2", target("tf2"), only)).toEqual(only);
	});
});
