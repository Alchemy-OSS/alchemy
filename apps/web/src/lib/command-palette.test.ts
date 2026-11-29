import { describe, expect, test } from "bun:test";

import {
	isPaletteShortcut,
	type PaletteGroup,
	PaletteStore,
	serverIdFromPath,
} from "./command-palette";

function group(id: string, order: number): PaletteGroup {
	return { commands: [], heading: id, id, order };
}

const KEY = {
	altKey: false,
	ctrlKey: false,
	key: "k",
	metaKey: false,
	shiftKey: false,
};

describe("PaletteStore", () => {
	test("opens, closes and tells its listeners", () => {
		const store = new PaletteStore();
		let calls = 0;
		const stop = store.subscribe(() => {
			calls += 1;
		});
		store.setOpen(true);
		store.setOpen(true);
		expect(store.getState().open).toBe(true);
		expect(calls).toBe(1);
		store.toggle();
		expect(store.getState().open).toBe(false);
		stop();
		store.toggle();
		expect(calls).toBe(2);
	});

	test("keeps groups in order", () => {
		const store = new PaletteStore();
		store.register(group("general", 100));
		store.register(group("server", 10));
		expect(store.getState().groups.map((g) => g.id)).toEqual([
			"server",
			"general",
		]);
	});

	test("a newer registration replaces the old one and survives its cleanup", () => {
		const store = new PaletteStore();
		const removeFirst = store.register(group("server", 10));
		const second = group("server", 10);
		const removeSecond = store.register(second);
		expect(store.getState().groups).toEqual([second]);
		removeFirst();
		expect(store.getState().groups).toEqual([second]);
		removeSecond();
		expect(store.getState().groups).toEqual([]);
	});

	test("navigation resets only when it is still the page's own", () => {
		const store = new PaletteStore();
		const first = () => undefined;
		const second = () => undefined;
		const resetFirst = store.setNavigate(first);
		store.setNavigate(second);
		resetFirst();
		expect(store.getState().navigate).toBe(second);
	});
});

describe("isPaletteShortcut", () => {
	test("Ctrl + K and Cmd + K", () => {
		expect(isPaletteShortcut({ ...KEY, ctrlKey: true })).toBe(true);
		expect(isPaletteShortcut({ ...KEY, key: "K", metaKey: true })).toBe(true);
	});

	test("nothing else", () => {
		expect(isPaletteShortcut(KEY)).toBe(false);
		expect(isPaletteShortcut({ ...KEY, ctrlKey: true, shiftKey: true })).toBe(
			false
		);
		expect(isPaletteShortcut({ ...KEY, ctrlKey: true, key: "j" })).toBe(false);
	});
});

describe("serverIdFromPath", () => {
	test("reads the id inside the panel", () => {
		expect(serverIdFromPath("/servers/abc")).toBe("abc");
		expect(serverIdFromPath("/servers/abc/console")).toBe("abc");
	});

	test("is null elsewhere", () => {
		expect(serverIdFromPath("/dashboard")).toBeNull();
		expect(serverIdFromPath("/servers")).toBeNull();
	});
});
