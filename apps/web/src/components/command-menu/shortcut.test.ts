/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	detectPlatform,
	isCommandMenuShortcut,
	isInsideCodeEditor,
	type ShortcutKeyEvent,
	shortcutKeys,
	shortcutText,
} from "./shortcut";

function key(overrides: Partial<ShortcutKeyEvent>): ShortcutKeyEvent {
	return {
		altKey: false,
		code: "KeyK",
		ctrlKey: false,
		key: "k",
		metaKey: false,
		shiftKey: false,
		...overrides,
	};
}

describe("isCommandMenuShortcut", () => {
	test("Ctrl+K and Cmd+K open the menu", () => {
		expect(isCommandMenuShortcut(key({ ctrlKey: true }))).toBe(true);
		expect(isCommandMenuShortcut(key({ metaKey: true }))).toBe(true);
	});

	test("caps lock (upper case K) still counts", () => {
		expect(isCommandMenuShortcut(key({ ctrlKey: true, key: "K" }))).toBe(true);
	});

	test("plain K, Shift, Alt and Ctrl+Cmd together do not", () => {
		expect(isCommandMenuShortcut(key({}))).toBe(false);
		expect(isCommandMenuShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(
			false
		);
		expect(isCommandMenuShortcut(key({ altKey: true, ctrlKey: true }))).toBe(
			false
		);
		expect(isCommandMenuShortcut(key({ ctrlKey: true, metaKey: true }))).toBe(
			false
		);
	});

	test("other letters do not", () => {
		expect(
			isCommandMenuShortcut(key({ code: "KeyF", ctrlKey: true, key: "f" }))
		).toBe(false);
	});

	test("keyboard layouts without Latin letters use the physical K key", () => {
		expect(
			isCommandMenuShortcut(key({ code: "KeyK", ctrlKey: true, key: "л" }))
		).toBe(true);
	});

	test("a Latin layout where K sits elsewhere follows the letter, not the key position", () => {
		// Dvorak: the physical K position types "t".
		expect(
			isCommandMenuShortcut(key({ code: "KeyK", ctrlKey: true, key: "t" }))
		).toBe(false);
	});

	test("ignored when another handler took it or while composing text", () => {
		expect(
			isCommandMenuShortcut(key({ ctrlKey: true, defaultPrevented: true }))
		).toBe(false);
		expect(
			isCommandMenuShortcut(key({ ctrlKey: true, isComposing: true }))
		).toBe(false);
	});
});

describe("platform hints", () => {
	test("Apple devices show Cmd, others Ctrl", () => {
		expect(detectPlatform({ platform: "MacIntel" })).toBe("mac");
		expect(detectPlatform({ userAgentData: { platform: "macOS" } })).toBe(
			"mac"
		);
		expect(detectPlatform({ platform: "iPhone" })).toBe("mac");
		expect(detectPlatform({ platform: "Win32" })).toBe("other");
		expect(detectPlatform({ userAgentData: { platform: "Linux" } })).toBe(
			"other"
		);
		expect(detectPlatform(undefined)).toBe("other");
	});

	test("key caps and spoken text", () => {
		expect(shortcutKeys("mac")).toEqual(["⌘", "K"]);
		expect(shortcutKeys("other")).toEqual(["Ctrl", "K"]);
		expect(shortcutText("mac")).toBe("Command K");
		expect(shortcutText("other")).toBe("Control K");
	});
});

describe("isInsideCodeEditor", () => {
	test("true only inside the Monaco editor", () => {
		const inside = {
			closest: (selector: string) => selector === ".monaco-editor",
		};
		const outside = { closest: () => null };
		expect(isInsideCodeEditor(inside as unknown as EventTarget)).toBe(true);
		expect(isInsideCodeEditor(outside as unknown as EventTarget)).toBe(false);
		expect(isInsideCodeEditor(null)).toBe(false);
	});
});
