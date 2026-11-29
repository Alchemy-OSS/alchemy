import { describe, expect, test } from "bun:test";

import {
	isShortcutOverviewKey,
	type ShortcutGroup,
	ShortcutStore,
} from "./shortcuts";

function group(id: string, order: number): ShortcutGroup {
	return { heading: id, id, items: [{ keys: ["X"], label: id }], order };
}

const KEY = { altKey: false, ctrlKey: false, key: "?", metaKey: false };

describe("ShortcutStore", () => {
	test("keeps groups in order", () => {
		const store = new ShortcutStore();
		store.register(group("files", 110));
		store.register(group("global", 0));
		expect(store.getGroups().map((g) => g.id)).toEqual(["global", "files"]);
	});

	test("a page takes its group with it when it leaves", () => {
		const store = new ShortcutStore();
		store.register(group("global", 0));
		const leave = store.register(group("console", 110));
		leave();
		expect(store.getGroups().map((g) => g.id)).toEqual(["global"]);
	});

	test("a newer registration survives the cleanup of the old one", () => {
		const store = new ShortcutStore();
		const removeFirst = store.register(group("console", 110));
		const second = group("console", 110);
		store.register(second);
		removeFirst();
		expect(store.getGroups()).toEqual([second]);
	});

	test("opens, closes and tells its listeners once per change", () => {
		const store = new ShortcutStore();
		let calls = 0;
		store.subscribe(() => {
			calls += 1;
		});
		store.setOpen(true);
		store.setOpen(true);
		expect(store.getState().open).toBe(true);
		expect(calls).toBe(1);
		store.toggle();
		expect(store.getState().open).toBe(false);
		expect(calls).toBe(2);
	});
});

describe("isShortcutOverviewKey", () => {
	test("a plain question mark", () => {
		expect(isShortcutOverviewKey(KEY)).toBe(true);
	});

	test("not with a modifier, not another key", () => {
		expect(isShortcutOverviewKey({ ...KEY, ctrlKey: true })).toBe(false);
		expect(isShortcutOverviewKey({ ...KEY, metaKey: true })).toBe(false);
		expect(isShortcutOverviewKey({ ...KEY, key: "/" })).toBe(false);
	});
});
