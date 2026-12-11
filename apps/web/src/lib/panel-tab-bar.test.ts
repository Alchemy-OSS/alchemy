import { describe, expect, test } from "bun:test";

import {
	PANEL_SECTIONS,
	PHONE_BAR_SECTIONS,
	sectionTabs,
} from "./panel/sections";
import {
	operatorTabItems,
	PANEL_TAB_BAR_SLOTS,
	type PanelTabItem,
	splitPanelTabs,
} from "./panel-tab-bar";

function tabs(names: string[], activeId?: string): PanelTabItem[] {
	return names.map((id) => ({
		active: id === activeId,
		href: `/p/${id}`,
		id,
		label: id,
	}));
}

function ids(items: PanelTabItem[]): string[] {
	return items.map((item) => item.id);
}

describe("splitPanelTabs", () => {
	test("five places: four sections and More", () => {
		expect(PANEL_TAB_BAR_SLOTS).toBe(5);
		const split = splitPanelTabs(tabs(["a", "b", "c", "d", "e", "f"]));
		expect(ids(split.bar)).toEqual(["a", "b", "c", "d"]);
		expect(ids(split.more)).toEqual(["e", "f"]);
	});

	test("a short panel keeps every section in the bar", () => {
		const split = splitPanelTabs(tabs(["fleet", "prices", "servers"]));
		expect(ids(split.bar)).toEqual(["fleet", "prices", "servers"]);
		expect(split.more).toEqual([]);
		expect(split.moreActive).toBe(false);
	});

	test("primary sections get the places first, in the panel's order", () => {
		const split = splitPanelTabs(
			tabs(["overview", "console", "files", "players", "mods", "settings"]),
			{ primary: ["settings", "overview", "console", "files"] }
		);
		expect(ids(split.bar)).toEqual([
			"overview",
			"console",
			"files",
			"settings",
		]);
		expect(ids(split.more)).toEqual(["players", "mods"]);
	});

	test("a missing primary section leaves its place to the next one", () => {
		const split = splitPanelTabs(
			tabs(["overview", "players", "mods", "backups", "settings"]),
			{ primary: ["overview", "console", "files", "settings"] }
		);
		expect(ids(split.bar)).toEqual(["overview", "players", "mods", "settings"]);
		expect(ids(split.more)).toEqual(["backups"]);
	});

	test("More is current when the open section is inside it", () => {
		const names = ["a", "b", "c", "d", "e"];
		expect(splitPanelTabs(tabs(names, "e")).moreActive).toBe(true);
		expect(splitPanelTabs(tabs(names, "b")).moreActive).toBe(false);
	});

	test("fewer places move more sections into More", () => {
		const split = splitPanelTabs(tabs(["a", "b", "c", "d"]), { slots: 4 });
		expect(ids(split.bar)).toEqual(["a", "b", "c"]);
		expect(ids(split.more)).toEqual(["d"]);
	});

	test("every section lands exactly once", () => {
		const list = tabs(["a", "b", "c", "d", "e", "f", "g"]);
		const split = splitPanelTabs(list, { primary: ["g", "c"] });
		expect([...ids(split.bar), ...ids(split.more)].sort()).toEqual(
			ids(list).sort()
		);
	});

	test("a bar needs room for a section and More", () => {
		expect(() => splitPanelTabs(tabs(["a"]), { slots: 1 })).toThrow();
	});
});

describe("operatorTabItems", () => {
	test("fleet, prices and the way back to the servers", () => {
		const items = operatorTabItems("/admin");
		expect(ids(items)).toEqual(["fleet", "prices", "servers"]);
		expect(items.map((item) => item.href)).toEqual([
			"/admin",
			"/admin/prices",
			"/dashboard",
		]);
	});

	test("marks the page you are on, and only that one", () => {
		const active = (pathname: string) =>
			ids(
				operatorTabItems(pathname, { complimentary: true }).filter(
					(item) => item.active
				)
			);
		expect(active("/admin")).toEqual(["fleet"]);
		expect(active("/admin/prices")).toEqual(["prices"]);
		expect(active("/admin/servers")).toEqual(["complimentary"]);
		expect(active("/admin/pricesx")).toEqual([]);
	});

	test("the complimentary server form only when a cloud is set up for it", () => {
		const items = operatorTabItems("/admin", { complimentary: true });
		expect(ids(items)).toEqual(["fleet", "prices", "complimentary", "servers"]);
		expect(items[2]?.href).toBe("/admin/servers");
	});
});

describe("server panel on phones", () => {
	const base = "/servers/abc";
	const active = (pathname: string) =>
		ids(sectionTabs(PANEL_SECTIONS, base, pathname).filter((t) => t.active));

	test("one link per section, the Overview named overview", () => {
		const list = sectionTabs(PANEL_SECTIONS, base, base);
		expect(list).toHaveLength(PANEL_SECTIONS.length);
		expect(list[0]).toMatchObject({ href: base, id: "overview" });
		expect(list.find((tab) => tab.id === "files")?.href).toBe(`${base}/files`);
		expect(new Set(ids(list)).size).toBe(list.length);
	});

	test("a section is current on its page and below it", () => {
		expect(active(`${base}/files`)).toEqual(["files"]);
		expect(active(`${base}/files/plugins`)).toEqual(["files"]);
		expect(active(`${base}/filesx`)).toEqual([]);
	});

	test("the Overview is current on its own page only", () => {
		expect(active(base)).toEqual(["overview"]);
		expect(active(`${base}/console`)).toEqual(["console"]);
	});

	test("every phone bar section is a real section", () => {
		const all = ids(sectionTabs(PANEL_SECTIONS, base, base));
		for (const id of PHONE_BAR_SECTIONS) {
			expect(all).toContain(id);
		}
	});

	test("the bar holds Overview, Console, Files and Settings", () => {
		const split = splitPanelTabs(
			sectionTabs(PANEL_SECTIONS, base, `${base}/players`),
			{ primary: PHONE_BAR_SECTIONS }
		);
		expect(ids(split.bar)).toEqual([
			"overview",
			"console",
			"files",
			"settings",
		]);
		expect(split.more).toHaveLength(PANEL_SECTIONS.length - 4);
		expect(split.moreActive).toBe(true);
	});
});
