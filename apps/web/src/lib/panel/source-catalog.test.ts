/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	catalogItem,
	type SourceCatalogItem,
} from "@alchemy/shared/source-mod-catalog";
import { SOURCE_MOD_CATALOG } from "@alchemy/shared/source-mod-catalog-data";
import type { InstallSourcePluginResponse } from "@alchemy/shared/source-mods";

import {
	catalogAction,
	catalogActionLabel,
	catalogFilters,
	filterCatalog,
	installedMessage,
	joinNames,
	neededBy,
	requiresLabel,
} from "./source-catalog";

function tf2Catalog(
	installed: Record<string, string> = {}
): SourceCatalogItem[] {
	return SOURCE_MOD_CATALOG.filter(
		(entry) => entry.games === null || entry.games.includes("tf2")
	).map((entry) => catalogItem(entry, installed[entry.id] ?? null));
}

function byId(items: readonly SourceCatalogItem[], id: string) {
	const item = items.find((entry) => entry.id === id);
	if (!item) {
		throw new Error(`no ${id} in the catalog`);
	}
	return item;
}

const ids = (items: readonly SourceCatalogItem[]) =>
	items.map((item) => item.id);

describe("filtering the one-click list", () => {
	test("a blank search and every kind keep the whole list in order", () => {
		const items = tf2Catalog();
		expect(ids(filterCatalog(items, "", "all"))).toEqual(ids(items));
		expect(ids(filterCatalog(items, "   ", "all"))).toEqual(ids(items));
	});

	test("a search matches names and descriptions, names first", () => {
		const items = tf2Catalog();
		const found = ids(filterCatalog(items, "mann", "all"));
		expect(found[0]).toBe("mannvsmann");
		expect(ids(filterCatalog(items, "deathmatch", "all"))).toContain(
			"soap-tf2dm"
		);
		expect(filterCatalog(items, "zzzz-nothing", "all")).toEqual([]);
	});

	test("a kind chip keeps only that kind", () => {
		const items = tf2Catalog();
		const libraries = filterCatalog(items, "", "library");
		expect(libraries.length).toBeGreaterThan(0);
		expect(libraries.every((item) => item.kind === "library")).toBe(true);
		expect(ids(libraries)).toContain("tf2attributes");
	});

	test("chips are offered only for kinds the list has", () => {
		const items = tf2Catalog();
		const plugins = items.filter((item) => item.kind === "plugin");
		expect(catalogFilters(plugins)).toEqual(["all", "plugin"]);
		expect(catalogFilters([])).toEqual(["all"]);
		const kinds = new Set(items.map((item) => item.kind));
		expect(catalogFilters(items)).toHaveLength(kinds.size + 1);
	});
});

describe("install buttons", () => {
	test("install, reinstall or update by the version on the server", () => {
		const fresh = byId(tf2Catalog(), "soap-tf2dm");
		expect(catalogAction(fresh)).toBe("install");
		expect(catalogActionLabel(fresh)).toBe("Install");

		const same = byId(
			tf2Catalog({ "soap-tf2dm": fresh.version }),
			"soap-tf2dm"
		);
		expect(catalogAction(same)).toBe("reinstall");
		expect(catalogActionLabel(same)).toBe("Reinstall");

		const older = byId(tf2Catalog({ "soap-tf2dm": "v0.1" }), "soap-tf2dm");
		expect(catalogAction(older)).toBe("update");
		expect(catalogActionLabel(older)).toBe(`Update to ${fresh.version}`);
	});
});

describe("requirements", () => {
	test("names are joined the way a sentence reads", () => {
		expect(joinNames([])).toBe("");
		expect(joinNames(["A"])).toBe("A");
		expect(joinNames(["A", "B"])).toBe("A and B");
		expect(joinNames(["A", "B", "C"])).toBe("A, B and C");
	});

	test("an entry that needs nothing says nothing", () => {
		const items = tf2Catalog();
		expect(requiresLabel(byId(items, "tf2attributes"), items)).toBeNull();
	});

	test("missing requirements are named as part of the install", () => {
		const items = tf2Catalog();
		expect(requiresLabel(byId(items, "mannvsmann"), items)).toBe(
			"Also installs TF2Attributes and Source Scramble, which it needs"
		);
	});

	test("only the missing ones are added when some are there", () => {
		const items = tf2Catalog({ tf2attributes: "1.7.5.1" });
		expect(requiresLabel(byId(items, "mannvsmann"), items)).toBe(
			"Needs TF2Attributes and Source Scramble; also installs Source Scramble"
		);
	});

	test("an installed entry or one with all it needs just lists them", () => {
		const all = tf2Catalog({ sourcescramble: "x", tf2attributes: "y" });
		expect(requiresLabel(byId(all, "mannvsmann"), all)).toBe(
			"Needs TF2Attributes and Source Scramble"
		);
		const installed = tf2Catalog({ mannvsmann: "z" });
		expect(requiresLabel(byId(installed, "mannvsmann"), installed)).toBe(
			"Needs TF2Attributes and Source Scramble"
		);
	});

	test("an entry another installed one needs names it", () => {
		const items = tf2Catalog({ mannvsmann: "z", tf2attributes: "y" });
		expect(neededBy(byId(items, "tf2attributes"), items)).toEqual([
			"Mann vs. Mann",
		]);
		expect(neededBy(byId(items, "mannvsmann"), items)).toEqual([]);
		const notInstalled = tf2Catalog({ tf2attributes: "y" });
		expect(neededBy(byId(notInstalled, "tf2attributes"), notInstalled)).toEqual(
			[]
		);
	});
});

describe("the toast after an install", () => {
	const result: InstallSourcePluginResponse = {
		alsoInstalled: [],
		catalogId: "mannvsmann",
		files: 3,
		kept: [],
		name: "Mann vs. Mann",
		restartRequired: false,
		skipped: [],
		version: "1.0",
	};

	test("names the entry and its version", () => {
		expect(installedMessage(result)).toBe("Installed Mann vs. Mann 1.0");
	});

	test("names what came with it", () => {
		expect(
			installedMessage({
				...result,
				alsoInstalled: ["TF2Attributes", "Source Scramble"],
			})
		).toBe(
			"Installed Mann vs. Mann 1.0 with TF2Attributes and Source Scramble"
		);
	});
});
