import { describe, expect, test } from "bun:test";

import type { PlayerListsResponse } from "@alchemy/shared/api";

import {
	applyActionToLists,
	batchSummary,
	PLAYER_ACTION_DONE,
	retryAfterSeconds,
} from "./players-pro-actions";
import { LISTS } from "./players-pro-fixtures";

function names(response: PlayerListsResponse, key: string): string[] {
	return (
		response.lists
			.find((list) => list.key === key)
			?.entries.map((entry) => entry.name) ?? []
	);
}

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
