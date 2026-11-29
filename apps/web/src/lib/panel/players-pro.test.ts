import { describe, expect, test } from "bun:test";

import type { PlayerListsResponse } from "@alchemy/shared/api";
import type { Player } from "@alchemy/shared/players";

import {
	applyActionToLists,
	batchSummary,
	broadcastCommand,
	bulkQuestion,
	capacityOf,
	createPlayerKeys,
	entryCountLabel,
	filterListEntries,
	filterPlayers,
	inputTarget,
	isOperator,
	isValidPlayerTarget,
	isWhitelisted,
	listAddAction,
	listRole,
	MESSAGE_MAX_CHARS,
	membershipOf,
	messageCommand,
	nextPlayerSort,
	onlineRowActions,
	PLAYER_ACTION_DONE,
	parsePlayerNames,
	playerTargetNoun,
	pruneSelection,
	retryAfterSeconds,
	selectionState,
	sortPlayers,
	supportsPrivateMessage,
	targetInput,
	toggleSelected,
	undoAction,
	undoInput,
} from "./players-pro";

function player(name: string, extra: Partial<Player> = {}): Player {
	return {
		durationSeconds: null,
		name,
		pingMs: null,
		score: null,
		steamId: null,
		userId: null,
		uuid: null,
		...extra,
	};
}

const LISTS: PlayerListsResponse = {
	lists: [
		{
			entries: [{ detail: "Level 4", name: "Alex", uuid: "uuid-alex" }],
			key: "ops",
			label: "Operators",
			path: "ops.json",
		},
		{
			entries: [
				{ detail: null, name: "Alex", uuid: null },
				{ detail: null, name: "Steve", uuid: null },
			],
			key: "whitelist",
			label: "Whitelist",
			path: "whitelist.json",
		},
		{
			entries: [{ detail: "Griefing", name: "Herobrine", uuid: null }],
			key: "banned",
			label: "Banned players",
			path: "banned-players.json",
		},
		{
			entries: [{ detail: null, name: "10.0.0.1", uuid: null }],
			key: "banned-ips",
			label: "Banned IPs",
			path: "banned-ips.json",
		},
	],
};

function names(response: PlayerListsResponse, key: string): string[] {
	return (
		response.lists
			.find((list) => list.key === key)
			?.entries.map((entry) => entry.name) ?? []
	);
}

describe("player names", () => {
	test("a Java name is letters, digits, underscore, dot or dash", () => {
		expect(isValidPlayerTarget("minecraft-java", "Notch_01")).toBe(true);
		expect(isValidPlayerTarget("minecraft-java", "two words")).toBe(false);
		expect(isValidPlayerTarget("minecraft-java", "a;stop")).toBe(false);
		expect(isValidPlayerTarget("minecraft-java", "")).toBe(false);
		expect(isValidPlayerTarget("minecraft-java", "x".repeat(33))).toBe(false);
	});

	test("a Bedrock gamertag may hold spaces, but not at the ends", () => {
		expect(isValidPlayerTarget("minecraft-bedrock", "Cool Gamer 7")).toBe(true);
		expect(isValidPlayerTarget("minecraft-bedrock", " Cool")).toBe(false);
		expect(isValidPlayerTarget("minecraft-bedrock", 'a"b')).toBe(false);
	});

	test("Source games take a SteamID", () => {
		expect(isValidPlayerTarget("tf2", "STEAM_0:1:12345")).toBe(true);
		expect(isValidPlayerTarget("cs2", "[U:1:12345]")).toBe(true);
		expect(isValidPlayerTarget("cs2", "Notch")).toBe(false);
		expect(playerTargetNoun("cs2")).toBe("SteamID");
		expect(playerTargetNoun("minecraft-java")).toBe("name");
	});

	test("pasted text splits on lines, commas and spaces", () => {
		const parsed = parsePlayerNames(
			"Alex, Steve\nNotch  jeb_;Dinnerbone\r\n",
			"minecraft-java"
		);
		expect(parsed.valid).toEqual([
			"Alex",
			"Steve",
			"Notch",
			"jeb_",
			"Dinnerbone",
		]);
		expect(parsed.invalid).toEqual([]);
	});

	test("repeats are dropped without regard to case, first spelling kept", () => {
		const parsed = parsePlayerNames("Alex alex ALEX Steve", "minecraft-java");
		expect(parsed.valid).toEqual(["Alex", "Steve"]);
	});

	test("names that would break a command are reported, not sent", () => {
		const parsed = parsePlayerNames("Alex\nbad!name\n@a", "minecraft-java");
		expect(parsed.valid).toEqual(["Alex"]);
		expect(parsed.invalid).toEqual(["bad!name", "@a"]);
	});

	test("Bedrock keeps spaces inside a gamertag", () => {
		const parsed = parsePlayerNames(
			"Cool  Gamer 7\nSteve, Alex",
			"minecraft-bedrock"
		);
		expect(parsed.valid).toEqual(["Cool Gamer 7", "Steve", "Alex"]);
	});

	test("empty text gives nothing", () => {
		expect(parsePlayerNames("  \n ,", "minecraft-java")).toEqual({
			invalid: [],
			valid: [],
		});
	});
});

describe("list actions", () => {
	test("each list adds with the matching action", () => {
		expect(listAddAction("minecraft-java", "ops")).toBe("op");
		expect(listAddAction("minecraft-java", "whitelist")).toBe("whitelist_add");
		expect(listAddAction("minecraft-java", "banned")).toBe("ban");
		expect(listAddAction("minecraft-bedrock", "allowlist")).toBe(
			"whitelist_add"
		);
	});

	test("lists the game cannot change from the console are read only", () => {
		expect(listAddAction("minecraft-java", "banned-ips")).toBeNull();
		expect(listAddAction("minecraft-bedrock", "permissions")).toBeNull();
		expect(listAddAction("minecraft-bedrock", "banned")).toBeNull();
	});

	test("list keys map to roles", () => {
		expect(listRole("ops")).toBe("ops");
		expect(listRole("allowlist")).toBe("whitelist");
		expect(listRole("banned")).toBe("banned");
		expect(listRole("banned-ips")).toBeNull();
	});

	test("a typed name becomes the API input, with a reason only where it is used", () => {
		expect(targetInput("minecraft-java", "ban", "Alex", "  Griefing ")).toEqual(
			{ action: "ban", name: "Alex", reason: "Griefing" }
		);
		expect(targetInput("minecraft-java", "op", "Alex", "ignored")).toEqual({
			action: "op",
			name: "Alex",
		});
		expect(targetInput("minecraft-java", "ban", "Alex", "  ")).toEqual({
			action: "ban",
			name: "Alex",
			reason: undefined,
		});
		expect(targetInput("tf2", "ban", "STEAM_0:1:5")).toEqual({
			action: "ban",
			steamId: "STEAM_0:1:5",
		});
	});

	test("the target of an input is its name, SteamID or user id", () => {
		expect(inputTarget({ action: "kick", name: "Alex" })).toBe("Alex");
		expect(inputTarget({ action: "ban", steamId: "[U:1:5]" })).toBe("[U:1:5]");
		expect(inputTarget({ action: "kick", userId: 7 })).toBe("7");
	});

	test("only operator and whitelist changes can be taken back", () => {
		expect(undoAction("op")).toBe("deop");
		expect(undoAction("deop")).toBe("op");
		expect(undoAction("whitelist_add")).toBe("whitelist_remove");
		expect(undoAction("whitelist_remove")).toBe("whitelist_add");
		expect(undoAction("kick")).toBeNull();
		expect(undoAction("ban")).toBeNull();
		expect(undoAction("pardon")).toBeNull();
	});

	test("an undo targets the same player by name", () => {
		expect(undoInput({ action: "op", name: "Alex" })).toEqual({
			action: "deop",
			name: "Alex",
		});
		expect(undoInput({ action: "ban", name: "Alex", reason: "x" })).toBeNull();
		expect(undoInput({ action: "op", steamId: "[U:1:5]" })).toBeNull();
	});
});

describe("search", () => {
	const online = [
		player("Alex", { uuid: "aaaa-1111" }),
		player("Steve", { steamId: "[U:1:42]" }),
		player("alexander"),
	];

	test("an empty search keeps everyone and returns a copy", () => {
		const result = filterPlayers(online, "  ");
		expect(result).toEqual(online);
		expect(result).not.toBe(online);
	});

	test("players match on name, UUID or SteamID, any case", () => {
		expect(filterPlayers(online, "ALEX").map((p) => p.name)).toEqual([
			"Alex",
			"alexander",
		]);
		expect(filterPlayers(online, "1111").map((p) => p.name)).toEqual(["Alex"]);
		expect(filterPlayers(online, "u:1:42").map((p) => p.name)).toEqual([
			"Steve",
		]);
		expect(filterPlayers(online, "nobody")).toEqual([]);
	});

	test("list entries match on name, UUID or detail", () => {
		const entries = [
			{ detail: "Griefing", name: "Herobrine", uuid: "h-1" },
			{ detail: null, name: "Alex", uuid: null },
		];
		expect(filterListEntries(entries, "grief")).toHaveLength(1);
		expect(filterListEntries(entries, "h-1")).toHaveLength(1);
		expect(filterListEntries(entries, "alex")[0]?.name).toBe("Alex");
		expect(filterListEntries(entries, "")).toHaveLength(2);
	});
});

describe("sort", () => {
	const online = [
		player("steve", { durationSeconds: 60, pingMs: 80, score: 3 }),
		player("Alex", { durationSeconds: 600, pingMs: 20, score: 9 }),
		player("Notch"),
	];

	test("by name ignores case and flips", () => {
		expect(
			sortPlayers(online, { descending: false, key: "name" }).map((p) => p.name)
		).toEqual(["Alex", "Notch", "steve"]);
		expect(
			sortPlayers(online, { descending: true, key: "name" }).map((p) => p.name)
		).toEqual(["steve", "Notch", "Alex"]);
	});

	test("players without a value come last in both directions", () => {
		expect(
			sortPlayers(online, { descending: false, key: "ping" }).map((p) => p.name)
		).toEqual(["Alex", "steve", "Notch"]);
		expect(
			sortPlayers(online, { descending: true, key: "ping" }).map((p) => p.name)
		).toEqual(["steve", "Alex", "Notch"]);
	});

	test("by score and by time", () => {
		expect(
			sortPlayers(online, { descending: true, key: "score" })[0]?.name
		).toBe("Alex");
		expect(
			sortPlayers(online, { descending: false, key: "time" })[0]?.name
		).toBe("steve");
	});

	test("the input is not changed", () => {
		const before = online.map((p) => p.name);
		sortPlayers(online, { descending: false, key: "name" });
		expect(online.map((p) => p.name)).toEqual(before);
	});

	test("a new column starts in its natural order, the same one flips", () => {
		const byName = { descending: false, key: "name" } as const;
		expect(nextPlayerSort(byName, "name")).toEqual({
			descending: true,
			key: "name",
		});
		expect(nextPlayerSort(byName, "score")).toEqual({
			descending: true,
			key: "score",
		});
		expect(nextPlayerSort(byName, "time")).toEqual({
			descending: true,
			key: "time",
		});
		expect(nextPlayerSort(byName, "ping")).toEqual({
			descending: false,
			key: "ping",
		});
	});
});

describe("membership", () => {
	const membership = membershipOf(LISTS.lists);

	test("names and UUIDs are found without regard to case", () => {
		expect(isOperator(membership, player("ALEX"))).toBe(true);
		expect(
			isOperator(membership, player("Renamed", { uuid: "UUID-ALEX" }))
		).toBe(true);
		expect(isOperator(membership, player("Steve"))).toBe(false);
		expect(isWhitelisted(membership, player("steve"))).toBe(true);
		expect(membership.banned.has("herobrine")).toBe(true);
	});

	test("only lists the game has are known", () => {
		expect([...membership.known].sort()).toEqual([
			"banned",
			"ops",
			"whitelist",
		]);
		expect(membershipOf([]).known.size).toBe(0);
	});

	test("an operator on the whitelist is offered the two removals", () => {
		expect(
			onlineRowActions("minecraft-java", membership, player("Alex"))
		).toEqual(["kick", "ban", "deop", "whitelist_remove"]);
	});

	test("a player on neither list is offered the two additions", () => {
		expect(
			onlineRowActions("minecraft-java", membership, player("Notch"))
		).toEqual(["kick", "ban", "op", "whitelist_add"]);
	});

	test("without readable lists both directions stay on offer", () => {
		expect(
			onlineRowActions("minecraft-java", membershipOf([]), player("Notch"))
		).toEqual([
			"kick",
			"ban",
			"op",
			"deop",
			"whitelist_add",
			"whitelist_remove",
		]);
	});

	test("Source games offer kick and ban, never unban on an online row", () => {
		expect(onlineRowActions("tf2", membership, player("Alex"))).toEqual([
			"kick",
			"ban",
		]);
	});
});

describe("messages", () => {
	test("only Minecraft can whisper to one player", () => {
		expect(supportsPrivateMessage("minecraft-java")).toBe(true);
		expect(supportsPrivateMessage("minecraft-bedrock")).toBe(true);
		expect(supportsPrivateMessage("tf2")).toBe(false);
		expect(messageCommand("tf2", "Alex", "hi")).toBeNull();
	});

	test("a whisper is one clean line", () => {
		expect(messageCommand("minecraft-java", "Alex", "  hello\nthere  ")).toBe(
			"tell Alex hello there"
		);
		expect(messageCommand("minecraft-bedrock", "Cool Gamer", "hi")).toBe(
			'tell "Cool Gamer" hi'
		);
	});

	test("an unsafe name or an empty message sends nothing", () => {
		expect(messageCommand("minecraft-java", "Alex stop", "hi")).toBeNull();
		expect(messageCommand("minecraft-java", "Alex", " \n ")).toBeNull();
	});

	test("a broadcast drops line breaks and is cut to the limit", () => {
		expect(broadcastCommand("Restart in 5 min\nstop")).toBe(
			"say Restart in 5 min stop"
		);
		expect(broadcastCommand("   ")).toBeNull();
		const long = broadcastCommand("x".repeat(MESSAGE_MAX_CHARS + 50));
		expect(long).toHaveLength("say ".length + MESSAGE_MAX_CHARS);
	});
});

describe("capacity", () => {
	test("label and fraction", () => {
		expect(capacityOf(5, 20)).toEqual({
			fraction: 0.25,
			full: false,
			label: "5 / 20",
		});
		expect(capacityOf(20, 20).full).toBe(true);
		expect(capacityOf(25, 20).fraction).toBe(1);
	});

	test("an unknown maximum shows only the count", () => {
		expect(capacityOf(3, 0)).toEqual({ fraction: 0, full: false, label: "3" });
		expect(capacityOf(3, -1).label).toBe("3");
	});
});

describe("lists kept in step with an action", () => {
	test("a ban adds the player with the reason", () => {
		const next = applyActionToLists(LISTS, {
			action: "ban",
			name: "Griefer",
			reason: " Lava ",
		});
		expect(names(next, "banned")).toEqual(["Herobrine", "Griefer"]);
		expect(next.lists[2]?.entries[1]).toEqual({
			detail: "Lava",
			name: "Griefer",
			uuid: null,
		});
		expect(names(next, "banned-ips")).toEqual(["10.0.0.1"]);
	});

	test("an unban removes the player, any case", () => {
		const next = applyActionToLists(LISTS, {
			action: "pardon",
			name: "herobrine",
		});
		expect(names(next, "banned")).toEqual([]);
	});

	test("adding someone who is already listed changes nothing", () => {
		const next = applyActionToLists(LISTS, {
			action: "whitelist_add",
			name: "steve",
		});
		expect(next.lists[1]).toBe(LISTS.lists[1]);
	});

	test("removing someone who is not listed changes nothing", () => {
		const next = applyActionToLists(LISTS, { action: "deop", name: "Nobody" });
		expect(next.lists[0]).toBe(LISTS.lists[0]);
	});

	test("op and deop only touch the operators", () => {
		const added = applyActionToLists(LISTS, { action: "op", name: "Steve" });
		expect(names(added, "ops")).toEqual(["Alex", "Steve"]);
		expect(added.lists[1]).toBe(LISTS.lists[1]);
		const removed = applyActionToLists(added, { action: "deop", name: "Alex" });
		expect(names(removed, "ops")).toEqual(["Steve"]);
	});

	test("a kick, or an input without a name, leaves the lists alone", () => {
		expect(applyActionToLists(LISTS, { action: "kick", name: "Alex" })).toBe(
			LISTS
		);
		expect(applyActionToLists(LISTS, { action: "ban", userId: 4 })).toBe(LISTS);
	});

	test("the input lists are not changed", () => {
		applyActionToLists(LISTS, { action: "ban", name: "Griefer" });
		expect(names(LISTS, "banned")).toEqual(["Herobrine"]);
	});
});

describe("batches", () => {
	test("the wait after too many requests is read and capped", () => {
		expect(retryAfterSeconds({ retryAfterSeconds: 4 })).toBe(4);
		expect(retryAfterSeconds({ retryAfterSeconds: 600 })).toBe(30);
		expect(retryAfterSeconds({ retryAfterSeconds: 0 })).toBeNull();
		expect(retryAfterSeconds({ retryAfterSeconds: "4" })).toBeNull();
		expect(retryAfterSeconds(null)).toBeNull();
		expect(retryAfterSeconds("nope")).toBeNull();
	});

	test("the summary counts and names what failed", () => {
		expect(batchSummary("Whitelisted", 1, [])).toBe("Whitelisted 1 player");
		expect(batchSummary(PLAYER_ACTION_DONE.ban, 4, [])).toBe(
			"Banned 4 players"
		);
		expect(batchSummary("Banned", 2, ["Bob"])).toBe(
			"Banned 2 players. 1 failed: Bob"
		);
		expect(batchSummary("Banned", 0, ["a", "b", "c", "d", "e"])).toBe(
			"Banned 0 players. 5 failed: a, b, c and 2 more"
		);
	});
});

describe("selection", () => {
	test("toggle adds and removes without changing the input", () => {
		const start = new Set(["a"]);
		expect([...toggleSelected(start, "b")]).toEqual(["a", "b"]);
		expect([...toggleSelected(start, "a")]).toEqual([]);
		expect([...start]).toEqual(["a"]);
	});

	test("rows that left the screen leave the selection", () => {
		expect([
			...pruneSelection(new Set(["a", "b", "c"]), ["b", "c", "d"]),
		]).toEqual(["b", "c"]);
	});

	test("all, some or none of the visible rows", () => {
		expect(selectionState(new Set(), ["a", "b"])).toBe("none");
		expect(selectionState(new Set(["a"]), ["a", "b"])).toBe("some");
		expect(selectionState(new Set(["a", "b", "z"]), ["a", "b"])).toBe("all");
		expect(selectionState(new Set(["a"]), [])).toBe("none");
	});
});

describe("copy", () => {
	test("the question before a bulk action names the count", () => {
		expect(bulkQuestion("pardon", 3).title).toBe("Unban 3 players?");
		expect(bulkQuestion("deop", 1).title).toBe(
			"Remove operator from 1 player?"
		);
		expect(bulkQuestion("whitelist_remove", 2).title).toBe(
			"Remove 2 players from the whitelist?"
		);
		expect(bulkQuestion("kick", 4).title).toBe("Kick 4 players?");
		expect(bulkQuestion("ban", 4).body).toContain("unbanned");
	});

	test("the entry count shows the matches while a search is on", () => {
		expect(entryCountLabel(12, 12)).toBe("12 entries");
		expect(entryCountLabel(1, 1)).toBe("1 entry");
		expect(entryCountLabel(3, 12)).toBe("3 of 12 entries");
		expect(entryCountLabel(0, 0)).toBe("0 entries");
	});
});

describe("page keys", () => {
	const press = (key: string, extra: object = {}) => ({
		altKey: false,
		ctrlKey: false,
		key,
		metaKey: false,
		...extra,
	});

	test("a plain letter comes back in lower case", () => {
		const keys = createPlayerKeys(() => 1000);
		expect(keys(press("F"), false)).toBe("f");
		expect(keys(press("Escape"), false)).toBe("escape");
	});

	test("typing, modifiers and held keys are left alone", () => {
		const keys = createPlayerKeys(() => 1000);
		expect(keys(press("f"), true)).toBeNull();
		expect(keys(press("f", { ctrlKey: true }), false)).toBeNull();
		expect(keys(press("f", { metaKey: true }), false)).toBeNull();
		expect(keys(press("f", { altKey: true }), false)).toBeNull();
		expect(keys(press("f", { repeat: true }), false)).toBeNull();
	});

	test("the letter after G belongs to the panel's navigation", () => {
		let time = 1000;
		const keys = createPlayerKeys(() => time);
		expect(keys(press("g"), false)).toBeNull();
		time += 300;
		expect(keys(press("f"), false)).toBeNull();
		time += 300;
		expect(keys(press("f"), false)).toBe("f");
	});

	test("G wears off after a moment", () => {
		let time = 1000;
		const keys = createPlayerKeys(() => time);
		expect(keys(press("g"), false)).toBeNull();
		time += 5000;
		expect(keys(press("m"), false)).toBe("m");
	});
});
