import { describe, expect, test } from "bun:test";

import {
	applyConsoleSuggestion,
	CONSOLE_SUGGESTION_LIMIT,
	completeConsoleInput,
	consoleCommands,
	consoleUsage,
} from "./console-commands";
import {
	CONSOLE_HISTORY_LIMIT,
	consoleHistoryKey,
	NO_HISTORY_CURSOR,
	parseConsoleHistory,
	pushConsoleHistory,
	searchConsoleHistory,
	stepConsoleHistory,
} from "./console-history";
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
import {
	CONSOLE_FONT_DEFAULT,
	CONSOLE_VIEW_FILTERS,
	ConsoleGate,
	type ConsoleStreamEvent,
	consoleConnection,
	consoleLineLevel,
	consoleViewEntries,
	DEFAULT_CONSOLE_VIEW,
	hideConsoleTimestamp,
	isConsoleViewFilter,
	joinPastedCommands,
	newLinesLabel,
	parseConsoleViewPrefs,
	splitPastedCommands,
	stepConsoleFontSize,
	terminalConsoleLine,
} from "./console-view";

const ESC = String.fromCharCode(27);
const JAVA = consoleCommands("minecraft-java");

function values(input: string, players: string[] = []): string[] {
	return completeConsoleInput(input, JAVA, players).items.map(
		(item) => item.value
	);
}

describe("console autocomplete", () => {
	test("every game has commands, sorted and without repeats", () => {
		for (const game of [
			"minecraft-java",
			"minecraft-bedrock",
			"cs2",
			"tf2",
		] as const) {
			const names = consoleCommands(game).map((spec) => spec.name);
			expect(names.length).toBeGreaterThan(10);
			expect(new Set(names).size).toBe(names.length);
			expect([...names].sort((a, b) => a.localeCompare(b))).toEqual(names);
		}
	});

	test("nothing is offered for an empty box", () => {
		expect(completeConsoleInput("", JAVA).items).toEqual([]);
		expect(completeConsoleInput("   ", JAVA).items).toEqual([]);
	});

	test("command names by prefix, with a hint", () => {
		const completion = completeConsoleInput("game", JAVA);
		expect(completion.from).toBe(0);
		expect(completion.items.map((item) => item.value)).toEqual([
			"gamemode",
			"gamerule",
		]);
		expect(completion.items[0]?.hint).toBe("Change a player's game mode");
		expect(completion.items[0]?.kind).toBe("command");
		expect(completion.items[0]?.more).toBe(true);
	});

	test("a leading slash and capitals are accepted", () => {
		const completion = completeConsoleInput("/GAME", JAVA);
		expect(completion.from).toBe(1);
		expect(completion.items.map((item) => item.value)).toEqual([
			"gamemode",
			"gamerule",
		]);
	});

	test("the list is capped", () => {
		expect(completeConsoleInput("s", JAVA).items.length).toBeLessThanOrEqual(
			CONSOLE_SUGGESTION_LIMIT
		);
		expect(completeConsoleInput("s", JAVA, [], 3).items).toHaveLength(3);
	});

	test("a finished command that needs nothing more is not offered again", () => {
		expect(values("stop")).toEqual([]);
		const completion = completeConsoleInput("stop", JAVA);
		expect(completion.usage).toBe("stop");
		expect(completion.usageHint).toBe("Save and stop the server");
	});

	test("sub-commands after the command", () => {
		const completion = completeConsoleInput("whitelist ", JAVA);
		expect(completion.from).toBe(10);
		expect(completion.items.map((item) => item.value)).toEqual([
			"add",
			"remove",
			"list",
			"on",
			"off",
			"reload",
		]);
		expect(completion.usage).toBe("whitelist <add|remove|list|on|off|reload>");
		expect(values("whitelist re")).toEqual(["remove", "reload"]);
	});

	test("choices for a value", () => {
		expect(values("gamemode ")).toEqual([
			"survival",
			"creative",
			"adventure",
			"spectator",
		]);
		expect(values("gamemode c")).toEqual(["creative"]);
		expect(values("time set n")).toEqual(["noon", "night"]);
		expect(completeConsoleInput("gamemode c", JAVA).usage).toBe(
			"gamemode <mode> [player]"
		);
	});

	test("online players where a player goes", () => {
		const players = ["Steve", "Alex", "Big Bob"];
		expect(values("op ", players)).toEqual(["Steve", "Alex", '"Big Bob"']);
		expect(values("whitelist add a", players)).toEqual(["Alex"]);
		// Names also match in the middle, after the ones that start with it.
		expect(values("kick e", players)).toEqual(["Steve", "Alex"]);
		expect(values("gamemode creative st", players)).toEqual(["Steve"]);
		const [first] = completeConsoleInput("op ", JAVA, players).items;
		expect(first?.kind).toBe("player");
		expect(first?.hint).toBe("Online");
	});

	test("free text gets the usage line but no suggestions", () => {
		const completion = completeConsoleInput("say hello wor", JAVA);
		expect(completion.items).toEqual([]);
		expect(completion.usage).toBe("say <message>");
	});

	test("an unknown command offers nothing", () => {
		const completion = completeConsoleInput("lp user ", JAVA, ["Steve"]);
		expect(completion.items).toEqual([]);
		expect(completion.usage).toBeNull();
	});

	test("taking a suggestion replaces the word being typed", () => {
		const input = "whitelist ad";
		const completion = completeConsoleInput(input, JAVA);
		const [add] = completion.items;
		expect(add?.value).toBe("add");
		expect(add ? applyConsoleSuggestion(input, completion, add) : "").toBe(
			"whitelist add "
		);
		const slash = completeConsoleInput("/sto", JAVA);
		const [stop] = slash.items;
		expect(stop ? applyConsoleSuggestion("/sto", slash, stop) : "").toBe(
			"/stop"
		);
	});

	test("usage of a command", () => {
		const gamemode = JAVA.find((spec) => spec.name === "gamemode");
		expect(gamemode ? consoleUsage(["gamemode"], gamemode) : "").toBe(
			"gamemode <mode> [player]"
		);
	});
});

describe("console command history", () => {
	test("key per server", () => {
		expect(consoleHistoryKey("abc")).toBe("alchemy:console-history:abc");
	});

	test("parse survives bad storage", () => {
		expect(parseConsoleHistory(null)).toEqual([]);
		expect(parseConsoleHistory("{")).toEqual([]);
		expect(parseConsoleHistory('{"a":1}')).toEqual([]);
		expect(parseConsoleHistory('["list",3,null,"stop"]')).toEqual([
			"list",
			"stop",
		]);
		expect(parseConsoleHistory('["a","b","c"]', 2)).toEqual(["b", "c"]);
	});

	test("push keeps each command once, newest last", () => {
		expect(pushConsoleHistory(["list", "stop"], " list ")).toEqual([
			"stop",
			"list",
		]);
		expect(pushConsoleHistory(["list"], "   ")).toEqual(["list"]);
		expect(pushConsoleHistory(["a", "b"], "c", 2)).toEqual(["b", "c"]);
		const many = Array.from({ length: 300 }, (_, index) => `cmd ${index}`);
		let history: string[] = [];
		for (const command of many) {
			history = pushConsoleHistory(history, command);
		}
		expect(history).toHaveLength(CONSOLE_HISTORY_LIMIT);
		expect(history.at(-1)).toBe("cmd 299");
	});

	test("search is newest first and ignores case", () => {
		const history = ["say hi", "list", "Say bye", "stop"];
		expect(searchConsoleHistory(history, "SAY")).toEqual(["Say bye", "say hi"]);
		expect(searchConsoleHistory(history, "")).toEqual([
			"stop",
			"Say bye",
			"list",
			"say hi",
		]);
		expect(searchConsoleHistory(history, "", 2)).toEqual(["stop", "Say bye"]);
		expect(searchConsoleHistory(history, "nothing")).toEqual([]);
	});

	test("Up walks back, Down walks forward and restores the draft", () => {
		const history = ["list", "say hi", "stop"];
		expect(stepConsoleHistory([], NO_HISTORY_CURSOR, "older", "x")).toBeNull();
		expect(
			stepConsoleHistory(history, NO_HISTORY_CURSOR, "newer", "x")
		).toBeNull();
		const first = stepConsoleHistory(
			history,
			NO_HISTORY_CURSOR,
			"older",
			"dra"
		);
		expect(first).toEqual({
			cursor: { draft: "dra", index: 2 },
			value: "stop",
		});
		const second = first
			? stepConsoleHistory(history, first.cursor, "older", "stop")
			: null;
		expect(second?.value).toBe("say hi");
		expect(second?.cursor.draft).toBe("dra");
		const oldest = stepConsoleHistory(
			history,
			{ draft: "dra", index: 0 },
			"older",
			"list"
		);
		expect(oldest?.cursor.index).toBe(0);
		const forward = stepConsoleHistory(
			history,
			{ draft: "dra", index: 1 },
			"newer",
			"say hi"
		);
		expect(forward?.value).toBe("stop");
		const out = stepConsoleHistory(
			history,
			{ draft: "dra", index: 2 },
			"newer",
			"stop"
		);
		expect(out).toEqual({ cursor: NO_HISTORY_CURSOR, value: "dra" });
	});
});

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
});

describe("console pause gate", () => {
	function source() {
		const listeners = new Set<(event: ConsoleStreamEvent) => void>();
		let buffer: string[] = ["a"];
		return {
			emit(event: ConsoleStreamEvent) {
				buffer =
					event.type === "reset" ? event.lines : [...buffer, ...event.lines];
				for (const listener of listeners) {
					listener(event);
				}
			},
			listeners,
			subscribe(listener: (event: ConsoleStreamEvent) => void) {
				listeners.add(listener);
				listener({ lines: buffer, type: "reset" });
				return () => {
					listeners.delete(listener);
				};
			},
		};
	}

	test("passes events through while not paused", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		const seen: ConsoleStreamEvent[] = [];
		const stop = gate.subscribe((event) => seen.push(event));
		stream.emit({ lines: ["b"], type: "append" });
		expect(seen).toEqual([
			{ lines: ["a"], type: "reset" },
			{ lines: ["b"], type: "append" },
		]);
		expect(gate.held).toBe(0);
		stop();
		expect(stream.listeners.size).toBe(0);
	});

	test("holds lines back while paused and delivers them in order", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		const seen: ConsoleStreamEvent[] = [];
		const held: number[] = [];
		gate.subscribe((event) => seen.push(event));
		const stopHeld = gate.onHeld((count) => held.push(count));
		gate.setPaused(true);
		expect(gate.paused).toBe(true);
		stream.emit({ lines: ["b"], type: "append" });
		stream.emit({ lines: ["c", "d"], type: "append" });
		expect(seen).toHaveLength(1);
		expect(gate.held).toBe(3);
		expect(held).toEqual([1, 3]);
		gate.setPaused(false);
		expect(seen.at(-1)).toEqual({ lines: ["b", "c", "d"], type: "append" });
		expect(gate.held).toBe(0);
		expect(held.at(-1)).toBe(0);
		stopHeld();
		stream.emit({ lines: ["e"], type: "append" });
		expect(seen.at(-1)).toEqual({ lines: ["e"], type: "append" });
	});

	test("a reset while paused replaces what was held", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		const seen: ConsoleStreamEvent[] = [];
		gate.subscribe((event) => seen.push(event));
		gate.setPaused(true);
		stream.emit({ lines: ["b"], type: "append" });
		stream.emit({ lines: ["x"], type: "reset" });
		expect(gate.held).toBe(0);
		stream.emit({ lines: ["y"], type: "append" });
		expect(gate.held).toBe(1);
		gate.setPaused(false);
		expect(seen.at(-1)).toEqual({ lines: ["x", "y"], type: "reset" });
	});

	test("a view that joins during a pause still gets the buffer first", () => {
		const stream = source();
		const gate = new ConsoleGate(stream.subscribe);
		gate.setPaused(true);
		const seen: ConsoleStreamEvent[] = [];
		gate.subscribe((event) => seen.push(event));
		expect(seen).toEqual([{ lines: ["a"], type: "reset" }]);
		stream.emit({ lines: ["b"], type: "append" });
		expect(seen).toHaveLength(1);
	});
});
