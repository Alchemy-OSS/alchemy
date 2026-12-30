/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { GameServerDto } from "@alchemy/shared/api";

import {
	availableServerActions,
	buildEntries,
	buildSections,
	type CommandEntry,
	isRecentWorthy,
	mergeServers,
	pageEntries,
	serverIdFromPath,
	statusLabel,
	visibleTabs,
} from "./commands";
import { entryScore, matchScore, queryTokens, rankEntries } from "./rank";

function makeServer(overrides: Partial<GameServerDto> = {}): GameServerDto {
	return {
		agentConnected: true,
		connectAddress: "smp.example.com",
		gameId: "minecraft-java",
		id: "srv1",
		name: "Survival SMP",
		powerState: "running",
		slug: "survival-smp",
		status: "active",
		...overrides,
	} as GameServerDto;
}

const PAGES = {
	docsUrl: "https://docs.example.com",
	isAdmin: false,
	sftp: true,
};

function labels(entries: readonly CommandEntry[]) {
	return entries.map((entry) => entry.label);
}

describe("matchScore", () => {
	test("exact beats prefix beats word start beats inside a word", () => {
		expect(matchScore("console", "Console")).toBe(100);
		expect(matchScore("con", "Console")).toBe(80);
		expect(matchScore("console", "Open console")).toBe(60);
		expect(matchScore("sole", "Console")).toBe(40);
	});

	test("letters in order from a word start match fuzzily", () => {
		expect(matchScore("svsmp", "Survival SMP")).toBeGreaterThan(0);
		expect(matchScore("svsmp", "Survival SMP")).toBeLessThan(40);
		// Must start at a word start: "urv" inside "Survival" is a substring, "rvl" is not a fuzzy match.
		expect(matchScore("rvl", "Survival")).toBe(0);
	});

	test("no match is zero and accents are ignored", () => {
		expect(matchScore("xyz", "Console")).toBe(0);
		expect(matchScore("creeper", "Créeper world")).toBe(80);
	});

	test("queryTokens lowercases and splits on spaces", () => {
		expect(queryTokens("  SMP   Console ")).toEqual(["smp", "console"]);
		expect(queryTokens("   ")).toEqual([]);
	});

	test("every word must match the label, detail or a keyword", () => {
		const entry = {
			detail: "Survival SMP",
			keywords: ["terminal"],
			label: "Console",
		};
		expect(entryScore(entry, ["smp", "console"])).toBeGreaterThan(0);
		expect(entryScore(entry, ["terminal"])).toBeGreaterThan(0);
		expect(entryScore(entry, ["smp", "files"])).toBe(0);
	});
});

describe("rankEntries", () => {
	test("server by name ranks above its tabs and actions", () => {
		const entries = buildEntries([makeServer()], PAGES);
		const ranked = rankEntries(entries, "survival");
		expect(ranked[0]?.id).toBe("server:srv1");
	});

	test("server name plus tab finds that tab first", () => {
		const entries = buildEntries(
			[
				makeServer(),
				makeServer({ id: "srv2", name: "Creative", slug: "creative" }),
			],
			PAGES
		);
		const ranked = rankEntries(entries, "creative con");
		expect(ranked[0]?.id).toBe("tab:srv2:console");
	});

	test("boost puts the open server's matches first and limit caps the list", () => {
		const servers = [
			makeServer(),
			makeServer({ id: "srv2", name: "Creative", slug: "creative" }),
		];
		const entries = buildEntries(servers, PAGES);
		const ranked = rankEntries(entries, "restart", {
			boost: (entry) => (entry.serverId === "srv2" ? 8 : 0),
			limit: 1,
		});
		expect(ranked).toHaveLength(1);
		expect(ranked[0]?.id).toBe("action:srv2:restart");
	});

	test("an empty query ranks nothing", () => {
		expect(rankEntries(buildEntries([makeServer()], PAGES), "  ")).toEqual([]);
	});

	test("hidden keywords find renamed actions (hibernate finds Sleep)", () => {
		const ranked = rankEntries(
			buildEntries([makeServer()], PAGES),
			"hibernate"
		);
		expect(ranked[0]?.label).toBe("Sleep");
	});
});

describe("availableServerActions (permission and state filtering)", () => {
	test("owner of a running server gets every action", () => {
		expect(availableServerActions(makeServer())).toEqual([
			"restart",
			"stop",
			"console",
			"copy-address",
			"backup",
			"sleep",
			"kill",
		]);
	});

	test("stopped server offers Start and no Force kill", () => {
		const actions = availableServerActions(
			makeServer({ powerState: "stopped" })
		);
		expect(actions).toContain("start");
		expect(actions).not.toContain("stop");
		expect(actions).not.toContain("kill");
	});

	test("member without power or backups sees no power, sleep or backup actions", () => {
		const actions = availableServerActions(
			makeServer({ access: { permissions: ["console.read"], role: "member" } })
		);
		expect(actions).toEqual(["console", "copy-address"]);
	});

	test("member without console.read gets no console action", () => {
		const actions = availableServerActions(
			makeServer({ access: { permissions: ["power"], role: "member" } })
		);
		expect(actions).not.toContain("console");
		expect(actions).toContain("restart");
		expect(actions).not.toContain("backup");
	});

	test("asleep server offers Wake, not power or backups", () => {
		const actions = availableServerActions(
			makeServer({
				agentConnected: false,
				powerState: null,
				status: "hibernated",
			})
		);
		expect(actions).toEqual(["wake", "console", "copy-address"]);
	});

	test("asleep trial server with no hours left cannot wake", () => {
		const actions = availableServerActions(
			makeServer({
				agentConnected: false,
				status: "hibernated",
				trial: { freeHoursRemaining: 0 },
			} as Partial<GameServerDto>)
		);
		expect(actions).not.toContain("wake");
	});

	test("suspended server cannot wake", () => {
		expect(
			availableServerActions(
				makeServer({ agentConnected: false, status: "suspended" })
			)
		).not.toContain("wake");
	});

	test("unreachable agent hides power and backup actions", () => {
		const actions = availableServerActions(
			makeServer({ agentConnected: false })
		);
		expect(actions).toEqual(["console", "copy-address"]);
	});

	test("no address, no copy action", () => {
		expect(
			availableServerActions(makeServer({ connectAddress: null }))
		).not.toContain("copy-address");
	});
});

describe("visibleTabs", () => {
	test("owner of a Minecraft server sees all eleven tabs", () => {
		expect(visibleTabs(makeServer()).map((tab) => tab.label)).toEqual([
			"Overview",
			"Console",
			"Files",
			"Players",
			"Mods",
			"Backups",
			"Schedules",
			"Worlds",
			"Activity",
			"Ask Alchemy",
			"Settings",
		]);
	});

	test("games without worlds have no Worlds tab", () => {
		const tabs = visibleTabs(makeServer({ gameId: "tf2" })).map((t) => t.label);
		expect(tabs).not.toContain("Worlds");
	});

	test("#264: games without mods or a player list have neither tab", () => {
		const tabs = visibleTabs(makeServer({ gameId: "terraria" })).map(
			(t) => t.label
		);
		expect(tabs).not.toContain("Mods");
		expect(tabs).not.toContain("Players");
		expect(tabs).toContain("Console");
	});

	test("members only see tabs their permissions allow", () => {
		const tabs = visibleTabs(
			makeServer({ access: { permissions: ["console.read"], role: "member" } })
		).map((tab) => tab.label);
		expect(tabs).toEqual([
			"Overview",
			"Console",
			"Activity",
			"Ask Alchemy",
			"Settings",
		]);
	});
});

describe("entries and pages", () => {
	test("deleted servers are left out", () => {
		const entries = buildEntries([makeServer({ status: "deleted" })], PAGES);
		expect(entries.some((entry) => entry.serverId)).toBe(false);
	});

	test("pages include deploy, account and docs; SFTP and Operator follow flags", () => {
		const all = labels(pageEntries({ ...PAGES, isAdmin: true }));
		expect(all).toContain("Deploy a new server");
		expect(all).toContain("Security");
		expect(all).toContain("Preferences");
		expect(all).toContain("Webhook");
		expect(all).toContain("SFTP");
		expect(all).toContain("Operator");
		expect(all).toContain("Docs");
		const none = labels(
			pageEntries({ docsUrl: null, isAdmin: false, sftp: false })
		);
		expect(none).not.toContain("SFTP");
		expect(none).not.toContain("Operator");
		expect(none).not.toContain("Docs");
	});

	test("customer words say asleep, not hibernated", () => {
		expect(statusLabel(makeServer({ status: "hibernated" }))).toBe("Asleep");
		expect(statusLabel(makeServer({ status: "hibernating" }))).toBe(
			"Going to sleep"
		);
		expect(statusLabel(makeServer())).toBe("Running");
	});

	test("no label a customer reads says hibernate", () => {
		const entries = buildEntries(
			[
				makeServer(),
				makeServer({ agentConnected: false, id: "s2", status: "hibernated" }),
			],
			PAGES
		);
		for (const entry of entries) {
			expect(
				`${entry.label} ${entry.detail ?? ""}`.toLowerCase()
			).not.toContain("hibernat");
		}
	});

	test("only servers, tabs and actions go into the recent list", () => {
		const entries = buildEntries([makeServer()], PAGES);
		const server = entries.find((entry) => entry.id === "server:srv1");
		const page = entries.find((entry) => entry.id === "page:dashboard");
		expect(server && isRecentWorthy(server)).toBe(true);
		expect(page && isRecentWorthy(page)).toBe(false);
	});
});

describe("serverIdFromPath and mergeServers", () => {
	test("reads the id from panel URLs only", () => {
		expect(serverIdFromPath("/servers/abc")).toBe("abc");
		expect(serverIdFromPath("/servers/abc/console")).toBe("abc");
		expect(serverIdFromPath("/servers")).toBeNull();
		expect(serverIdFromPath("/dashboard")).toBeNull();
		expect(serverIdFromPath(null)).toBeNull();
	});

	test("the panel's copy of the open server replaces the list's copy", () => {
		const stale = makeServer({ powerState: "stopped" });
		const live = makeServer({ powerState: "running" });
		expect(mergeServers([stale], live)).toEqual([live]);
		expect(mergeServers(undefined, live)).toEqual([live]);
		expect(mergeServers([stale], undefined)).toEqual([stale]);
	});
});

describe("buildSections", () => {
	const servers = [
		makeServer(),
		makeServer({ id: "srv2", name: "Creative", slug: "creative" }),
	];
	const entries = buildEntries(servers, PAGES);

	test("no search: recent first, then the open server's actions and tabs, servers, pages", () => {
		const sections = buildSections({
			currentServerId: "srv1",
			entries,
			query: "",
			recentIds: ["server:srv2", "action:srv1:restart", "gone:id"],
		});
		expect(sections.map((section) => section.id)).toEqual([
			"recent",
			"actions",
			"tabs",
			"servers",
			"pages",
			"account",
			"help",
		]);
		expect(sections[0]?.items.map((entry) => entry.id)).toEqual([
			"server:srv2",
			"action:srv1:restart",
		]);
		expect(sections[0]?.heading).toBe("Recent");
		expect(sections[1]?.heading).toBe("Actions for Survival SMP");
		// Shown once: Restart is in Recent, so not again under Actions.
		const actionIds = sections[1]?.items.map((entry) => entry.id) ?? [];
		expect(actionIds).not.toContain("action:srv1:restart");
		expect(actionIds.every((id) => id.startsWith("action:srv1:"))).toBe(true);
		// Other servers' tabs stay out of the default view.
		const tabIds = sections[2]?.items.map((entry) => entry.id) ?? [];
		expect(tabIds.every((id) => id.startsWith("tab:srv1:"))).toBe(true);
	});

	test("no search outside a server: no actions or tabs sections", () => {
		const sections = buildSections({
			currentServerId: null,
			entries,
			query: "",
			recentIds: [],
		});
		expect(sections.map((section) => section.id)).toEqual([
			"servers",
			"pages",
			"account",
			"help",
		]);
	});

	test("search: one ranked list with the open server first", () => {
		const sections = buildSections({
			currentServerId: "srv2",
			entries,
			query: "restart",
			recentIds: [],
		});
		expect(sections).toHaveLength(1);
		expect(sections[0]?.items[0]?.id).toBe("action:srv2:restart");
	});

	test("search: a recent pick wins a tie", () => {
		const sections = buildSections({
			currentServerId: null,
			entries,
			query: "restart",
			recentIds: ["action:srv2:restart"],
		});
		expect(sections[0]?.items[0]?.id).toBe("action:srv2:restart");
	});

	test("search with no match gives no sections", () => {
		expect(
			buildSections({
				currentServerId: null,
				entries,
				query: "zzzz",
				recentIds: [],
			})
		).toEqual([]);
	});
});
