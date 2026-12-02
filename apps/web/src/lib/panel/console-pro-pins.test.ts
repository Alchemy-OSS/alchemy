import { describe, expect, test } from "bun:test";

import {
	addConsolePin,
	CONSOLE_PIN_LIMIT,
	consolePinsKey,
	defaultPinLabel,
	isPinned,
	isPinTemplate,
	moveConsolePin,
	parseConsolePins,
	pinPrefill,
	pinPreview,
	removeConsolePin,
} from "./console-pins";

describe("saved console commands", () => {
	const pins = [
		{ command: "list", label: "list" },
		{ argPlaceholder: "message", command: "say {arg}", label: "say" },
		{ command: "save-all", label: "save-all" },
	];

	test("key, templates and previews", () => {
		expect(consolePinsKey("abc")).toBe("alchemy:console-pins:abc");
		expect(isPinTemplate("say {arg}")).toBe(true);
		expect(isPinTemplate("list")).toBe(false);
		expect(pinPrefill("say {arg}")).toBe("say ");
		expect(pinPrefill("list")).toBe("list");
		expect(
			pinPreview({
				argPlaceholder: "message",
				command: "say {arg}",
				label: "say",
			})
		).toBe("say <message>");
		expect(pinPreview({ command: "op {arg}", label: "op" })).toBe("op <value>");
	});

	test("default label", () => {
		expect(defaultPinLabel("time  set day")).toBe("time set day");
		expect(defaultPinLabel("say {arg}")).toBe("say");
		const long = defaultPinLabel(
			"tellraw @a a very long message that goes on and on"
		);
		expect(long.length).toBeLessThanOrEqual(28);
		expect(long.endsWith("…")).toBe(true);
	});

	test("parse: null means defaults, bad entries and repeats are dropped", () => {
		expect(parseConsolePins(null)).toBeNull();
		expect(parseConsolePins("nope")).toBeNull();
		expect(parseConsolePins('{"a":1}')).toBeNull();
		expect(parseConsolePins("[]")).toEqual([]);
		expect(
			parseConsolePins(
				JSON.stringify([
					{ command: "list", label: "list" },
					{ command: "list", label: "again" },
					{ command: "  ", label: "blank" },
					{ command: "stop" },
					"stop",
					{ argPlaceholder: "player", command: "op {arg}", label: "" },
				])
			)
		).toEqual([
			{ argPlaceholder: undefined, command: "list", label: "list" },
			{ argPlaceholder: "player", command: "op {arg}", label: "op {arg}" },
		]);
	});

	test("add refuses blanks, repeats and a full list", () => {
		expect(addConsolePin(pins, "  ")).toEqual({
			ok: false,
			reason: "Type a command to save",
		});
		expect(addConsolePin(pins, " list ")).toEqual({
			ok: false,
			reason: "This command is already saved",
		});
		const added = addConsolePin(pins, " weather clear ");
		expect(added.ok && added.pins.at(-1)).toEqual({
			command: "weather clear",
			label: "weather clear",
		});
		const named = addConsolePin(pins, "time set day", " Day ");
		expect(named.ok && named.pins.at(-1)?.label).toBe("Day");
		const full = Array.from({ length: CONSOLE_PIN_LIMIT }, (_, index) => ({
			command: `cmd ${index}`,
			label: `cmd ${index}`,
		}));
		expect(addConsolePin(full, "one more").ok).toBe(false);
	});

	test("remove, move and isPinned", () => {
		expect(removeConsolePin(pins, "list").map((pin) => pin.command)).toEqual([
			"say {arg}",
			"save-all",
		]);
		expect(moveConsolePin(pins, "list", 1).map((pin) => pin.command)).toEqual([
			"say {arg}",
			"list",
			"save-all",
		]);
		expect(
			moveConsolePin(pins, "save-all", -1).map((pin) => pin.command)
		).toEqual(["list", "save-all", "say {arg}"]);
		// At either end, and for an unknown command, nothing moves.
		expect(moveConsolePin(pins, "list", -1)).toEqual(pins);
		expect(moveConsolePin(pins, "save-all", 1)).toEqual(pins);
		expect(moveConsolePin(pins, "nope", 1)).toEqual(pins);
		expect(isPinned(pins, " list ")).toBe(true);
		expect(isPinned(pins, "stop")).toBe(false);
		expect(isPinned(pins, "")).toBe(false);
	});
});
