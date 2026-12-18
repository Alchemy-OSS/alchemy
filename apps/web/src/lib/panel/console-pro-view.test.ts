import { describe, expect, test } from "bun:test";

import {
	CONSOLE_FONT_DEFAULT,
	CONSOLE_VIEW_FILTERS,
	consoleLineLevel,
	consoleViewEntries,
	DEFAULT_CONSOLE_VIEW,
	hideConsoleTimestamp,
	isConsoleViewFilter,
	joinPastedCommands,
	parseConsoleViewPrefs,
	splitPastedCommands,
	stepConsoleFontSize,
	terminalConsoleLine,
} from "./console-view";
import { consoleConnection } from "./console-view-connection";
import { newLinesLabel } from "./console-view-pause";

const ESC = String.fromCharCode(27);

describe("console view", () => {
	test("levels of Minecraft Java lines", () => {
		const level = (line: string) => consoleLineLevel("minecraft-java", line);
		expect(level("[12:00:00] [Server thread/INFO]: Done (3.2s)!")).toBe("info");
		expect(level("[12:00:00] [Server thread/WARN]: Can't keep up!")).toBe(
			"warn"
		);
		expect(level("[12:00:00] [Server thread/ERROR]: Failed to load")).toBe(
			"error"
		);
		expect(level("[12:00:00 ERROR]: Could not load plugin")).toBe("error");
		expect(level("java.lang.NullPointerException: oops")).toBe("error");
		expect(level("\tat net.minecraft.Server.run(Server.java:1)")).toBe("error");
		expect(level("Caused by: java.io.IOException")).toBe("error");
		// A chat line that names an exception is still chat.
		expect(
			level("[12:00:00] [Server thread/INFO]: <Steve> Exception in my base")
		).toBe("info");
		// The echo of a sent command is never a problem.
		expect(level("> say ERROR Exception")).toBe("info");
	});

	test("levels of the other games", () => {
		expect(
			consoleLineLevel("minecraft-bedrock", "[2026-01-01 12:00:00:000 ERROR] x")
		).toBe("error");
		expect(
			consoleLineLevel("minecraft-bedrock", "[2026-01-01 12:00:00:000 WARN] x")
		).toBe("warn");
		expect(
			consoleLineLevel("minecraft-bedrock", "[2026-01-01 12:00:00:000 INFO] x")
		).toBe("info");
		expect(consoleLineLevel("cs2", "Failed to load map")).toBe("error");
		expect(consoleLineLevel("tf2", "WARNING: something")).toBe("warn");
		expect(consoleLineLevel("tf2", "Server is ready")).toBe("info");
	});

	test("filters", () => {
		expect(CONSOLE_VIEW_FILTERS).toContain("errors");
		expect(isConsoleViewFilter("errors")).toBe(true);
		expect(isConsoleViewFilter("everything")).toBe(false);
		expect(isConsoleViewFilter(3)).toBe(false);
	});

	test("timestamps can be hidden", () => {
		expect(hideConsoleTimestamp("[12:00:00] [Server thread/INFO]: Done")).toBe(
			"[Server thread/INFO]: Done"
		);
		expect(hideConsoleTimestamp("[12:00:00 INFO]: Done")).toBe("[INFO]: Done");
		expect(
			hideConsoleTimestamp("[2026-01-01 12:00:00:000 INFO] Server started.")
		).toBe("[INFO] Server started.");
		expect(hideConsoleTimestamp("L 01/31/2026 - 12:00:00: Log file")).toBe(
			"Log file"
		);
		expect(hideConsoleTimestamp("> list")).toBe("> list");
		// Colour codes in front of the time stay.
		expect(hideConsoleTimestamp(`${ESC}[32m[12:00:00] hello`)).toBe(
			`${ESC}[32mhello`
		);
	});

	test("the terminal tints warnings and errors the game did not colour", () => {
		const on = { timestamps: true };
		expect(
			terminalConsoleLine("minecraft-java", "[12:00:00] [x/INFO]: fine", on)
		).toBe("[12:00:00] [x/INFO]: fine");
		expect(
			terminalConsoleLine("minecraft-java", "[12:00:00] [x/WARN]: slow", on)
		).toBe(`${ESC}[33m[12:00:00] [x/WARN]: slow${ESC}[0m`);
		expect(
			terminalConsoleLine("minecraft-java", "[12:00:00] [x/ERROR]: bad", {
				timestamps: false,
			})
		).toBe(`${ESC}[31m[x/ERROR]: bad${ESC}[0m`);
		const coloured = `${ESC}[35m[12:00:00] [x/ERROR]: bad${ESC}[0m`;
		expect(terminalConsoleLine("minecraft-java", coloured, on)).toBe(coloured);
	});

	test("entries of the plain view", () => {
		const lines = [
			"[12:00:00] [Server thread/INFO]: Done",
			"",
			`${ESC}[33m[12:00:01] [Server thread/WARN]: Slow${ESC}[0m`,
			"[12:00:02] [Server thread/ERROR]: Bad",
			"[12:00:03] [Server thread/INFO]: <Steve> hello",
			`${ESC}[2m> list${ESC}[0m`,
		];
		const on = { timestamps: true };
		const all = consoleViewEntries(lines, "minecraft-java", "all", on);
		expect(all.map((entry) => entry.id)).toEqual([0, 2, 3, 4, 5]);
		expect(all.map((entry) => entry.level)).toEqual([
			"info",
			"warn",
			"error",
			"info",
			"info",
		]);
		expect(
			consoleViewEntries(lines, "minecraft-java", "problems", on).map(
				(entry) => entry.text
			)
		).toEqual([
			"[12:00:01] [Server thread/WARN]: Slow",
			"[12:00:02] [Server thread/ERROR]: Bad",
		]);
		expect(
			consoleViewEntries(lines, "minecraft-java", "errors", {
				base: 100,
				timestamps: false,
			})
		).toEqual([
			{ id: 103, level: "error", text: "[Server thread/ERROR]: Bad" },
		]);
		expect(
			consoleViewEntries(lines, "minecraft-java", "chat", on).map(
				(entry) => entry.id
			)
		).toEqual([4]);
		expect(
			consoleViewEntries(lines, "minecraft-java", "commands", on).map(
				(entry) => entry.text
			)
		).toEqual(["> list"]);
		expect(
			consoleViewEntries(lines, "minecraft-java", "all", {
				matcher: (line) => line.includes("Steve"),
				timestamps: true,
			})
		).toHaveLength(1);
	});

	test("view preferences", () => {
		expect(parseConsoleViewPrefs(null)).toEqual(DEFAULT_CONSOLE_VIEW);
		expect(parseConsoleViewPrefs("{")).toEqual(DEFAULT_CONSOLE_VIEW);
		expect(parseConsoleViewPrefs("3")).toEqual(DEFAULT_CONSOLE_VIEW);
		expect(
			parseConsoleViewPrefs('{"fontSize":17,"timestamps":false,"wrap":"no"}')
		).toEqual({ fontSize: 16, timestamps: false, wrap: true });
		expect(parseConsoleViewPrefs('{"fontSize":400}').fontSize).toBe(20);
		expect(stepConsoleFontSize(CONSOLE_FONT_DEFAULT, 1)).toBe(14);
		expect(stepConsoleFontSize(CONSOLE_FONT_DEFAULT, -1)).toBe(12);
		expect(stepConsoleFontSize(16, 1)).toBe(18);
		expect(stepConsoleFontSize(20, 1)).toBe(20);
		expect(stepConsoleFontSize(11, -1)).toBe(11);
	});

	test("labels of the jump button", () => {
		expect(newLinesLabel(true, 0)).toBe("Paused");
		expect(newLinesLabel(true, 1)).toBe("Paused, 1 new line");
		expect(newLinesLabel(true, 12)).toBe("Paused, 12 new lines");
		expect(newLinesLabel(false, 12)).toBe("12 new lines");
		expect(newLinesLabel(false, 0)).toBe("Jump to latest");
	});

	test("pasted commands", () => {
		expect(splitPastedCommands("list\r\n\n  say hi  \rstop\n")).toEqual([
			"list",
			"say hi",
			"stop",
		]);
		expect(splitPastedCommands("list")).toEqual(["list"]);
		expect(splitPastedCommands(" \n ")).toEqual([]);
		expect(joinPastedCommands(["say", "hello", "there"])).toBe(
			"say hello there"
		);
	});

	test("connection label", () => {
		const open = (powerState: "running" | "stopped" | "crashed" | "starting") =>
			consoleConnection({ powerState, reconnectAttempt: 0, status: "open" });
		expect(open("running")).toMatchObject({
			canRetry: false,
			canStart: false,
			label: "Live",
			tone: "live",
		});
		expect(open("starting")).toMatchObject({ label: "Starting", tone: "busy" });
		expect(open("stopped")).toMatchObject({
			canStart: true,
			label: "Stopped",
			tone: "off",
		});
		expect(open("crashed")).toMatchObject({ canStart: true, label: "Crashed" });
		expect(
			consoleConnection({
				powerState: "running",
				reconnectAttempt: 0,
				status: "connecting",
			})
		).toMatchObject({ canRetry: false, label: "Connecting" });
		expect(
			consoleConnection({
				powerState: "running",
				reconnectAttempt: 1,
				status: "closed",
			})
		).toMatchObject({ canRetry: true, label: "Reconnecting" });
		expect(
			consoleConnection({
				powerState: null,
				reconnectAttempt: 3,
				status: "connecting",
			}).label
		).toBe("Reconnecting, attempt 3");
	});

	test("connection label while refreshing without the live connection", () => {
		const polling = (powerState: "running" | "stopped") =>
			consoleConnection({
				polling: true,
				powerState,
				reconnectAttempt: 4,
				status: "closed",
			});
		expect(polling("running")).toMatchObject({
			canRetry: true,
			label: "Running",
			tone: "live",
		});
		expect(polling("stopped")).toMatchObject({
			canStart: true,
			label: "Stopped",
		});
	});
});
