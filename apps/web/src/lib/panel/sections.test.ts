import { describe, expect, test } from "bun:test";

import {
	CONSOLE_MIN_HEIGHT,
	consoleFillHeight,
	isTypingTarget,
	PANEL_SECTIONS,
	sectionForKey,
	sectionHref,
	segmentOf,
	switchServerHref,
} from "./sections";

describe("panel sections", () => {
	test("every section has its own shortcut key and segment", () => {
		const keys = PANEL_SECTIONS.map((section) => section.key);
		const segments = PANEL_SECTIONS.map((section) => section.segment);
		expect(new Set(keys).size).toBe(keys.length);
		expect(new Set(segments).size).toBe(segments.length);
	});

	test("Overview comes first and Settings last", () => {
		expect(PANEL_SECTIONS[0]?.label).toBe("Overview");
		expect(PANEL_SECTIONS.at(-1)?.label).toBe("Settings");
	});

	test("the narrow strip keeps seven sections out of More", () => {
		expect(PANEL_SECTIONS.filter((section) => !section.more)).toHaveLength(7);
	});

	test("sectionHref", () => {
		expect(sectionHref("/servers/a", "")).toBe("/servers/a");
		expect(sectionHref("/servers/a", "console")).toBe("/servers/a/console");
	});

	test("sectionForKey ignores case and unknown keys", () => {
		expect(sectionForKey("c")?.segment).toBe("console");
		expect(sectionForKey("C")?.segment).toBe("console");
		expect(sectionForKey("o")?.segment).toBe("");
		expect(sectionForKey("z")).toBeNull();
	});
});

describe("segmentOf", () => {
	test("reads the section of a panel URL", () => {
		expect(segmentOf("/servers/a", "/servers/a")).toBe("");
		expect(segmentOf("/servers/a/files", "/servers/a")).toBe("files");
		expect(segmentOf("/servers/a/files/deep/path", "/servers/a")).toBe("files");
	});

	test("falls back to the Overview for anything else", () => {
		expect(segmentOf("/servers/a/unknown", "/servers/a")).toBe("");
		expect(segmentOf("/servers/ab/files", "/servers/a")).toBe("");
		expect(segmentOf("/dashboard", "/servers/a")).toBe("");
	});
});

describe("switchServerHref", () => {
	test("keeps the section", () => {
		expect(switchServerHref("/servers/a/console", "a", "b")).toBe(
			"/servers/b/console"
		);
		expect(switchServerHref("/servers/a", "a", "b")).toBe("/servers/b");
	});

	test("drops state that belongs to the first server", () => {
		expect(switchServerHref("/servers/a/files/world/data", "a", "b")).toBe(
			"/servers/b/files"
		);
	});

	test("lands on the Overview from outside the panel", () => {
		expect(switchServerHref("/dashboard", "a", "b")).toBe("/servers/b");
	});
});

describe("isTypingTarget", () => {
	test("fields and editable text", () => {
		expect(isTypingTarget({ tagName: "INPUT" })).toBe(true);
		expect(isTypingTarget({ tagName: "textarea" })).toBe(true);
		expect(isTypingTarget({ tagName: "SELECT" })).toBe(true);
		expect(isTypingTarget({ isContentEditable: true, tagName: "DIV" })).toBe(
			true
		);
	});

	test("anything inside the terminal, the editor or a dialog", () => {
		expect(isTypingTarget({ closest: () => ({}), tagName: "DIV" })).toBe(true);
	});

	test("the page itself", () => {
		expect(isTypingTarget(null)).toBe(false);
		expect(isTypingTarget({ closest: () => null, tagName: "BODY" })).toBe(
			false
		);
		expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
	});
});

describe("consoleFillHeight", () => {
	test("ends the console at the bottom of the window", () => {
		expect(
			consoleFillHeight({
				chrome: 150,
				stickyTop: 100,
				top: 260,
				viewport: 900,
			})
		).toBe(900 - 260 - 150 - 16);
	});

	test("fills from the stuck position when the page above is tall", () => {
		expect(
			consoleFillHeight({
				chrome: 150,
				stickyTop: 100,
				top: 520,
				viewport: 900,
			})
		).toBe(900 - 100 - 150 - 16);
	});

	test("never goes below the minimum", () => {
		expect(
			consoleFillHeight({
				chrome: 150,
				stickyTop: 100,
				top: 260,
				viewport: 420,
			})
		).toBe(CONSOLE_MIN_HEIGHT);
	});
});
