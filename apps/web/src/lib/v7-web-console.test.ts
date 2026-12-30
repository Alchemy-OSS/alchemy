/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	advanceConsoleTotal,
	consoleLogFileName,
	consoleLogText,
	consoleSearchMatcher,
	filterConsoleEntries,
	filterConsoleLines,
	formatLocalEcho,
	historyButtonLabel,
	isConsoleFindShortcut,
	isLocalEcho,
	isValidConsoleSearch,
	mergeConsoleHistory,
	reapplyConsoleSearch,
	searchStatusText,
} from "./panel/console";
import { consoleLineMatches } from "./panel/game-helpers";

describe("console filter, search and download", () => {
	test("Minecraft Java patterns", () => {
		const warn = "[12:00:00] [Server thread/WARN]: Can't keep up!";
		const error = "[12:00:00 ERROR]: Could not load plugin";
		const chat = "[12:00:01] [Server thread/INFO]: <Steve> hello";
		const secureChat =
			"[12:00:01] [Server thread/INFO]: [Not Secure] <Alex> hi";
		const say = "[12:00:01] [Server thread/INFO]: [Server] restarting";
		const command =
			"[12:00:02] [Server thread/INFO]: Steve issued server command: /gamemode creative";
		const info = "[12:00:03] [Server thread/INFO]: Done (3.2s)!";
		const gameId = "minecraft-java";
		expect(consoleLineMatches(gameId, "problems", warn)).toBe(true);
		expect(consoleLineMatches(gameId, "problems", error)).toBe(true);
		expect(consoleLineMatches(gameId, "problems", info)).toBe(false);
		expect(consoleLineMatches(gameId, "chat", chat)).toBe(true);
		expect(consoleLineMatches(gameId, "chat", secureChat)).toBe(true);
		expect(consoleLineMatches(gameId, "chat", say)).toBe(true);
		expect(consoleLineMatches(gameId, "chat", info)).toBe(false);
		expect(consoleLineMatches(gameId, "commands", command)).toBe(true);
		expect(consoleLineMatches(gameId, "commands", "> list")).toBe(true);
		expect(consoleLineMatches(gameId, "commands", info)).toBe(false);
		expect(consoleLineMatches(gameId, "all", info)).toBe(true);
	});

	test("Bedrock patterns", () => {
		const gameId = "minecraft-bedrock";
		expect(
			consoleLineMatches(
				gameId,
				"problems",
				"[2026-10-25 12:00:00:000 ERROR] Failed to load level"
			)
		).toBe(true);
		expect(
			consoleLineMatches(
				gameId,
				"problems",
				"[2026-10-25 12:00:00:000 INFO] Server started."
			)
		).toBe(false);
		expect(consoleLineMatches(gameId, "commands", "> list")).toBe(true);
	});

	test("Source patterns", () => {
		for (const gameId of ["cs2", "tf2"] as const) {
			expect(
				consoleLineMatches(
					gameId,
					"chat",
					'L 10/25/2026 - 12:00:00: "Gabe<2><[U:1:123]><Red>" say "gg"'
				)
			).toBe(true);
			expect(consoleLineMatches(gameId, "chat", "Console: hello")).toBe(true);
			expect(
				consoleLineMatches(gameId, "problems", "Warning: Unknown command")
			).toBe(true);
			expect(
				consoleLineMatches(
					gameId,
					"commands",
					'rcon from "1.2.3.4:5000": command "status"'
				)
			).toBe(true);
			expect(consoleLineMatches(gameId, "chat", "Map: de_dust2")).toBe(false);
		}
	});

	test("filterConsoleLines strips ANSI and combines level and search", () => {
		const lines = [
			"\u001b[33m[12:00:00] [Server thread/WARN]: Can't keep up!\u001b[0m",
			"[12:00:01] [Server thread/INFO]: <Steve> warn me",
			"",
		];
		expect(filterConsoleLines(lines, "minecraft-java", "problems")).toEqual([
			"[12:00:00] [Server thread/WARN]: Can't keep up!",
		]);
		const matcher = consoleSearchMatcher("WARN", {
			caseSensitive: false,
			regex: false,
		});
		expect(filterConsoleLines(lines, "minecraft-java", "all", matcher)).toEqual(
			[
				"[12:00:00] [Server thread/WARN]: Can't keep up!",
				"[12:00:01] [Server thread/INFO]: <Steve> warn me",
			]
		);
	});

	test("filtered entries keep their ids when a full buffer evicts", () => {
		const CAPACITY = 5000;
		const buffer = Array.from(
			{ length: CAPACITY },
			(_, i) =>
				`[12:00:00] [Server thread/${i % 2 ? "INFO" : "ERROR"}]: line ${i}`
		);
		let total = advanceConsoleTotal(0, { lines: buffer, type: "reset" });
		const before = filterConsoleEntries(
			buffer,
			"minecraft-java",
			"problems",
			null,
			total - buffer.length
		);
		const added = "[12:00:01] [Server thread/ERROR]: new failure";
		total = advanceConsoleTotal(total, { lines: [added], type: "append" });
		const next = [...buffer.slice(1), added];
		const base = total - next.length;
		const after = filterConsoleEntries(
			next,
			"minecraft-java",
			"problems",
			null,
			base
		);
		// Same filtered length: one matching line evicted, one appended.
		expect(after).toHaveLength(before.length);
		const beforeIds = new Map(before.map((e) => [e.id, e.text]));
		for (const entry of after.slice(0, -1)) {
			expect(beforeIds.get(entry.id)).toBe(entry.text);
		}
		expect(after.at(-1)).toEqual({ id: CAPACITY, text: added });
		expect(after.at(-1)?.id).toBe(base + next.length - 1);
		expect(before[0]?.id).toBe(0);
		expect(after[0]?.id).toBe(2);
	});

	test("Ctrl+F on Windows/Linux, Cmd+F only on Apple platforms", () => {
		const key = (overrides: Partial<KeyboardEvent>) => ({
			altKey: false,
			ctrlKey: false,
			key: "f",
			metaKey: false,
			...overrides,
		});
		expect(isConsoleFindShortcut(key({ ctrlKey: true }), "Win32")).toBe(true);
		expect(isConsoleFindShortcut(key({ ctrlKey: true }), "Linux x86_64")).toBe(
			true
		);
		expect(isConsoleFindShortcut(key({ metaKey: true }), "MacIntel")).toBe(
			true
		);
		// Ctrl+F stays emacs "cursor forward" on macOS.
		expect(isConsoleFindShortcut(key({ ctrlKey: true }), "MacIntel")).toBe(
			false
		);
		expect(
			isConsoleFindShortcut(key({ altKey: true, ctrlKey: true }), "Win32")
		).toBe(false);
		expect(
			isConsoleFindShortcut(key({ ctrlKey: true, key: "g" }), "Win32")
		).toBe(false);
	});

	test("a remounted terminal re-runs the open search", () => {
		const calls: unknown[][] = [];
		const controller = {
			findNext: (...args: unknown[]) => {
				calls.push(args);
				return true;
			},
		};
		const query = { caseSensitive: false, regex: false, term: "WARN" };
		expect(reapplyConsoleSearch(null, true, query)).toBe(false);
		expect(reapplyConsoleSearch(controller, true, query)).toBe(true);
		expect(calls).toEqual([[query, true]]);
		expect(reapplyConsoleSearch(controller, false, query)).toBe(false);
		expect(reapplyConsoleSearch(controller, true, { ...query, term: "" })).toBe(
			false
		);
		expect(
			reapplyConsoleSearch(controller, true, {
				...query,
				regex: true,
				term: "(",
			})
		).toBe(false);
		expect(calls).toHaveLength(1);
	});

	test("history button stays labelled after loading", () => {
		expect(historyButtonLabel("idle")).toBe("Load more history");
		expect(historyButtonLabel("loading")).toBe("Load more history");
		expect(historyButtonLabel("loaded")).toBe("History loaded");
	});

	test("search matcher: literal, case, regex, invalid", () => {
		const literal = consoleSearchMatcher("a.b", {
			caseSensitive: false,
			regex: false,
		});
		expect(literal?.("xa.by")).toBe(true);
		expect(literal?.("xaxby")).toBe(false);
		const cased = consoleSearchMatcher("Steve", {
			caseSensitive: true,
			regex: false,
		});
		expect(cased?.("steve")).toBe(false);
		const regex = consoleSearchMatcher("^\\[\\d+", {
			caseSensitive: false,
			regex: true,
		});
		expect(regex?.("[12:00]")).toBe(true);
		expect(
			consoleSearchMatcher("(", { caseSensitive: false, regex: true })
		).toBe(null);
		expect(
			isValidConsoleSearch("(", { caseSensitive: false, regex: true })
		).toBe(false);
		expect(
			isValidConsoleSearch("(", { caseSensitive: false, regex: false })
		).toBe(true);
	});

	test("search status text", () => {
		expect(searchStatusText("", true, null, null)).toBe("");
		expect(searchStatusText("x", false, null, null)).toBe("Invalid pattern");
		expect(searchStatusText("x", true, { count: 0, index: -1 }, null)).toBe(
			"No matches"
		);
		expect(searchStatusText("x", true, { count: 12, index: 2 }, null)).toBe(
			"3 of 12"
		);
		expect(searchStatusText("x", true, null, 1)).toBe("1 line");
		expect(searchStatusText("x", true, null, 4)).toBe("4 lines");
	});

	test("log filename and text", () => {
		expect(
			consoleLogFileName("my-server", new Date("2026-10-25T12:34:56.789Z"))
		).toBe("my-server-console-2026-10-25T12-34-56-789Z.log");
		expect(consoleLogText(["\u001b[31mred\u001b[0m", "plain"])).toBe(
			"red\nplain\n"
		);
		expect(consoleLogText([])).toBe("");
	});

	test("history merge: no loss, no duplicates, echoes kept", () => {
		const echo = formatLocalEcho("list");
		expect(isLocalEcho(echo)).toBe(true);
		expect(isLocalEcho("> list")).toBe(false);
		const history = ["a", "b", "c", "d"];
		expect(mergeConsoleHistory(history, ["c", "d", "e"], 100)).toEqual([
			"a",
			"b",
			"c",
			"d",
			"e",
		]);
		expect(mergeConsoleHistory(history, ["c", echo, "d"], 100)).toEqual([
			"a",
			"b",
			"c",
			echo,
			"d",
		]);
		// The live buffer lags the history: the socket delivers the rest.
		expect(mergeConsoleHistory(history, ["b", "c"], 100)).toEqual([
			"a",
			"b",
			"c",
		]);
		expect(mergeConsoleHistory(history, [], 100)).toEqual(history);
		expect(mergeConsoleHistory(history, ["x", "y"], 100)).toEqual(history);
		// The buffer already holds more than the server still has.
		const longer = ["w", "a", echo, "b", "c", "d", "e"];
		expect(mergeConsoleHistory(history, longer, 100)).toEqual(longer);
		expect(mergeConsoleHistory(history, ["d", "e"], 3)).toEqual([
			"c",
			"d",
			"e",
		]);
	});
});
