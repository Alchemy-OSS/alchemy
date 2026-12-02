import { describe, expect, test } from "bun:test";

import {
	normalizeServerGroup,
	resolveServerGroup,
	ServerGroupInputSchema,
	serverGroupKey,
	serverGroupNames,
} from "./server-groups";

describe("server groups", () => {
	test("normalize trims, collapses spaces and drops empty names", () => {
		expect(normalizeServerGroup("  Big   Lobby  ")).toBe("Big Lobby");
		expect(normalizeServerGroup("   ")).toBeNull();
		expect(normalizeServerGroup("")).toBeNull();
		expect(normalizeServerGroup(null)).toBeNull();
		expect(normalizeServerGroup(undefined)).toBeNull();
	});

	test("keys ignore case", () => {
		expect(serverGroupKey("Lobby")).toBe(serverGroupKey(" lobby "));
		expect(serverGroupKey(null)).toBe("");
	});

	test("names: once each, first spelling wins, natural order", () => {
		expect(
			serverGroupNames([
				{ group: "Group 10" },
				{ group: "lobby" },
				{ group: null },
				{},
				{ group: "Lobby" },
				{ group: "Group 2" },
			])
		).toEqual(["Group 2", "Group 10", "lobby"]);
	});

	test("resolve keeps the spelling of an existing group", () => {
		expect(resolveServerGroup("LOBBY", ["Lobby", "Survival"])).toBe("Lobby");
		expect(resolveServerGroup(" Creative ", ["Lobby"])).toBe("Creative");
		expect(resolveServerGroup("  ", ["Lobby"])).toBeNull();
	});

	test("input schema", () => {
		expect(ServerGroupInputSchema.parse(" Lobby ")).toBe("Lobby");
		expect(ServerGroupInputSchema.parse(null)).toBeNull();
		expect(ServerGroupInputSchema.safeParse("x".repeat(33)).success).toBe(
			false
		);
		expect(ServerGroupInputSchema.safeParse("a\nb").success).toBe(false);
	});
});
