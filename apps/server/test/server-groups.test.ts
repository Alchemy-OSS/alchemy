import { describe, expect, test } from "bun:test";
import { toGameServerDto } from "@alchemy/db/dto";
import { UpdateServerInputSchema } from "@alchemy/shared/api";
import { GAMES } from "@alchemy/shared/games";
import {
	accessFor,
	OWNER_ACCESS,
	type Permission,
} from "@alchemy/shared/permissions";

import { ApiHttpError } from "../src/lib/errors";
import { assertCanUpdate } from "../src/routes/servers";
import { planServerGroup } from "../src/services/server-group";

const game = GAMES.cs2;
const member = (...granted: Permission[]) => accessFor("member", granted);

describe("planServerGroup", () => {
	test("leaves the label alone when the request has none", () => {
		expect(planServerGroup("Lobby", undefined)).toBeUndefined();
	});

	test("sets, renames and clears", () => {
		expect(planServerGroup(null, "Lobby")).toBe("Lobby");
		expect(planServerGroup(undefined, "  Big   Lobby ")).toBe("Big Lobby");
		expect(planServerGroup("Lobby", "Survival")).toBe("Survival");
		expect(planServerGroup("Lobby", null)).toBeNull();
		expect(planServerGroup("Lobby", "")).toBeNull();
	});

	test("no change when the label is the same", () => {
		expect(planServerGroup("Lobby", " Lobby ")).toBeUndefined();
		expect(planServerGroup(null, null)).toBeUndefined();
		expect(planServerGroup(undefined, "")).toBeUndefined();
	});

	test("a change of case is a change", () => {
		expect(planServerGroup("lobby", "Lobby")).toBe("Lobby");
	});
});

describe("PATCH group input", () => {
	test("accepts a name, an empty string or null", () => {
		expect(UpdateServerInputSchema.parse({ group: " Lobby " }).group).toBe(
			"Lobby"
		);
		expect(UpdateServerInputSchema.parse({ group: "" }).group).toBe("");
		expect(UpdateServerInputSchema.parse({ group: null }).group).toBeNull();
		expect(UpdateServerInputSchema.parse({}).group).toBeUndefined();
	});

	test("refuses long names and control characters", () => {
		expect(
			UpdateServerInputSchema.safeParse({ group: "x".repeat(33) }).success
		).toBe(false);
		expect(
			UpdateServerInputSchema.safeParse({ group: "a\u0007b" }).success
		).toBe(false);
	});
});

describe("who may set a group", () => {
	test("the owner and members with settings", () => {
		expect(() =>
			assertCanUpdate(OWNER_ACCESS, game, { group: "Lobby" })
		).not.toThrow();
		expect(() =>
			assertCanUpdate(member("settings"), game, { group: "Lobby" })
		).not.toThrow();
	});

	test("not members without settings, even with mods or power", () => {
		expect(() =>
			assertCanUpdate(member("power"), game, { group: "Lobby" })
		).toThrow(ApiHttpError);
		expect(() =>
			assertCanUpdate(member("mods"), game, { group: "Lobby", variables: {} })
		).toThrow(ApiHttpError);
	});
});

describe("the group in the server answer", () => {
	const doc = (fields: Record<string, unknown> = {}) =>
		({
			_id: { toString: () => "s1" },
			agent: { buildId: "old" },
			agentConnected: true,
			autoHibernate: { enabled: false, idleMinutes: 60 },
			billing: { mode: "free" },
			createdAt: new Date(0),
			customDomains: [],
			gameId: "minecraft-java",
			ipv4: "1.2.3.4",
			localPort: null,
			location: "fsn1",
			name: "x",
			planId: "spark",
			slug: "mc-abc123",
			status: "hibernated",
			updatedAt: new Date(0),
			variables: new Map(),
			...fields,
		}) as never;

	test("servers saved before groups existed come back in no group", () => {
		expect(toGameServerDto(doc()).group).toBeNull();
	});

	test("a stored group comes back as it was saved", () => {
		expect(toGameServerDto(doc({ group: "Lobby" })).group).toBe("Lobby");
	});
});
