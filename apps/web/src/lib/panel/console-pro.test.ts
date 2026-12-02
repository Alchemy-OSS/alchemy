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
