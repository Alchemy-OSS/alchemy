import { describe, expect, test } from "bun:test";

import { FLEET_SHORTCUTS, fleetKeyCommand } from "./dashboard-keys";

describe("keyboard", () => {
	const key = (
		value: string,
		mods: Partial<{
			altKey: boolean;
			ctrlKey: boolean;
			metaKey: boolean;
			shiftKey: boolean;
		}> = {}
	) =>
		fleetKeyCommand({
			altKey: false,
			ctrlKey: false,
			key: value,
			metaKey: false,
			shiftKey: false,
			...mods,
		});

	test("J, K and the arrows move; shift extends the selection", () => {
		expect(key("j")).toEqual({ delta: 1, extend: false, type: "move" });
		expect(key("ArrowUp")).toEqual({ delta: -1, extend: false, type: "move" });
		expect(key("J", { shiftKey: true })).toEqual({
			delta: 1,
			extend: true,
			type: "move",
		});
	});

	test("letters act on the row", () => {
		expect(key("Enter")).toEqual({ type: "open" });
		expect(key("o")).toEqual({ type: "open" });
		expect(key("c")).toEqual({ type: "console" });
		expect(key("a")).toEqual({ type: "copyAddress" });
		expect(key("s")).toEqual({ action: "start", type: "power" });
		expect(key("r")).toEqual({ action: "restart", type: "power" });
		expect(key("t")).toEqual({ action: "stop", type: "power" });
		expect(key("p")).toEqual({ type: "pin" });
		expect(key("x")).toEqual({ type: "select" });
		expect(key("/")).toEqual({ type: "search" });
		expect(key("Escape")).toEqual({ type: "escape" });
	});

	test("Ctrl or Cmd + A selects all; other combinations are not ours", () => {
		expect(key("a", { ctrlKey: true })).toEqual({ type: "selectAll" });
		expect(key("a", { metaKey: true })).toEqual({ type: "selectAll" });
		expect(key("r", { ctrlKey: true })).toBeNull();
		expect(key("s", { metaKey: true })).toBeNull();
		expect(key("s", { altKey: true })).toBeNull();
		expect(key("R", { shiftKey: true })).toBeNull();
		expect(key("k", { ctrlKey: true })).toBeNull();
		expect(key("?")).toBeNull();
		expect(key("g")).toBeNull();
	});

	test("the overview lists every shortcut once", () => {
		const labels = FLEET_SHORTCUTS.map((item) => item.label);
		expect(new Set(labels).size).toBe(labels.length);
		expect(labels.join(" ")).not.toContain("ibernat");
	});
});
