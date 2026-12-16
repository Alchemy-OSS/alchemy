import { describe, expect, test } from "bun:test";

import type { GameServerDto } from "@alchemy/shared/api";
import type { Permission } from "@alchemy/shared/permissions";

import { availableActions } from "@/components/server-power-actions";

import {
	dashboardQueryString,
	filterServers,
	matchesInOtherStatuses,
	parseDashboardFilters,
	syncFiltersFromUrl,
} from "./dashboard";
import {
	bulkActionCounts,
	bulkTargets,
	confirmCopy,
	needsConfirm,
} from "./dashboard-bulk";
import { groupServers } from "./dashboard-fleet";
import {
	bulkResultRows,
	canSetGroup,
	canSleep,
	matchesGroupFilter,
	moveTitle,
	NO_GROUP,
	NO_GROUP_LABEL,
	parseGroupFilter,
	withSleep,
} from "./dashboard-groups";

function server(partial: Partial<GameServerDto>): GameServerDto {
	return {
		agentConnected: true,
		autoHibernate: { enabled: true, idleMinutes: 15 },
		billing: {
			currentPeriodEnd: null,
			mode: "subscription",
			subscriptionId: null,
		},
		connectAddress: "castle.play.example.com",
		createdAt: "2026-01-01T00:00:00.000Z",
		gameId: "minecraft-java",
		hostname: null,
		id: "s1",
		ipv4: "1.2.3.4",
		ipv6: null,
		lastSeenAt: null,
		location: "fsn1",
		name: "Castle",
		planId: "ember",
		powerState: "running",
		slug: "abc123",
		status: "active",
		statusMessage: null,
		updatedAt: "2026-01-01T00:00:00.000Z",
		variables: {},
		...partial,
	};
}

const FLEET: GameServerDto[] = [
	server({ group: "Lobby", id: "hub", name: "Hub" }),
	server({ group: "lobby ", id: "hub2", name: "Hub 2", powerState: "stopped" }),
	server({ group: "Group 10", id: "g10", name: "Ten" }),
	server({ group: "Group 2", id: "g2", name: "Two" }),
	server({ group: null, id: "loose", name: "Loose" }),
	// An answer from an older API has no group field at all.
	server({ id: "old", name: "Old", status: "hibernated" }),
];

const ids = (list: readonly { id: string }[]) => list.map((entry) => entry.id);
const member = (...permissions: Permission[]): GameServerDto["access"] => ({
	permissions,
	role: "member",
});

describe("group filter", () => {
	test("no filter shows every server", () => {
		expect(FLEET.every((entry) => matchesGroupFilter(entry, undefined))).toBe(
			true
		);
		expect(FLEET.every((entry) => matchesGroupFilter(entry, ""))).toBe(true);
	});

	test("a group name matches without case or extra spaces", () => {
		expect(
			ids(filterServers(FLEET, { group: "LOBBY", q: "", status: "all" }))
		).toEqual(["hub", "hub2"]);
	});

	test("'not in a group' shows servers with no label or no field", () => {
		expect(
			ids(filterServers(FLEET, { group: NO_GROUP, q: "", status: "all" }))
		).toEqual(["loose", "old"]);
	});

	test("the group filter works together with search and status", () => {
		expect(
			ids(filterServers(FLEET, { group: "Lobby", q: "", status: "stopped" }))
		).toEqual(["hub2"]);
		expect(
			ids(filterServers(FLEET, { group: "Lobby", q: "hub 2", status: "all" }))
		).toEqual(["hub2"]);
	});

	test("search finds servers by their group name", () => {
		expect(ids(filterServers(FLEET, { q: "group 1", status: "all" }))).toEqual([
			"g10",
		]);
	});

	test("'matches under other statuses' keeps the group filter", () => {
		expect(
			matchesInOtherStatuses(FLEET, {
				group: "Lobby",
				q: "",
				status: "sleeping",
			})
		).toBe(2);
	});

	test("the filter round-trips through the URL", () => {
		const filters = parseDashboardFilters(
			new URLSearchParams("group=Big%20%20Lobby&status=running")
		);
		expect(filters).toEqual({ group: "Big Lobby", q: "", status: "running" });
		expect(dashboardQueryString(filters)).toBe(
			"?status=running&group=Big+Lobby"
		);
		const none = parseDashboardFilters(new URLSearchParams("group=-"));
		expect(none.group).toBe(NO_GROUP);
		expect(dashboardQueryString(none)).toBe("?group=-");
	});

	test("a URL without a group shows every group", () => {
		expect(parseGroupFilter(null)).toBeUndefined();
		expect(parseGroupFilter("   ")).toBeUndefined();
		expect(dashboardQueryString({ group: "", q: "", status: "all" })).toBe("");
	});

	test("an over-long group in the URL is cut to the longest name", () => {
		expect(parseGroupFilter("x".repeat(80))).toBe("x".repeat(32));
	});

	test("a change of group alone is picked up from the URL", () => {
		const prev = { q: "", status: "all" as const };
		const fromUrl = { group: "Lobby", q: "", status: "all" as const };
		expect(syncFiltersFromUrl(prev, fromUrl)).toBe(fromUrl);
	});
});

describe("group by server group", () => {
	test("one section per group in natural order, 'not in a group' last", () => {
		const sections = groupServers(FLEET, "group", new Set());
		expect(sections.map((section) => section.label)).toEqual([
			"Group 2",
			"Group 10",
			"Lobby",
			NO_GROUP_LABEL,
		]);
		expect(ids(sections[2]?.servers ?? [])).toEqual(["hub", "hub2"]);
		expect(ids(sections[3]?.servers ?? [])).toEqual(["loose", "old"]);
	});

	test("pinned servers still come first", () => {
		const sections = groupServers(FLEET, "group", new Set(["loose"]));
		expect(ids(sections[0]?.servers ?? [])).toEqual(["loose"]);
		expect(sections.at(-1)?.label).toBe(NO_GROUP_LABEL);
		expect(ids(sections.at(-1)?.servers ?? [])).toEqual(["old"]);
	});
});

describe("bulk sleep", () => {
	const fleetActions = (entry: GameServerDto) =>
		withSleep(availableActions(entry), entry);

	test("only servers that are on can be put to sleep", () => {
		const selection = [
			server({ id: "on" }),
			server({ id: "stopped", powerState: "stopped" }),
			server({ id: "asleep", powerState: null, status: "hibernated" }),
			server({ id: "going", status: "hibernating" }),
			server({ id: "suspended", status: "suspended" }),
			server({ agentConnected: false, id: "lost", status: "unreachable" }),
		];
		const { targets, skipped } = bulkTargets(selection, "sleep", fleetActions);
		expect(ids(targets)).toEqual(["on", "stopped", "lost"]);
		expect(ids(skipped)).toEqual(["asleep", "going", "suspended"]);
		expect(bulkActionCounts(selection, fleetActions).sleep).toBe(3);
	});

	test("members need the power permission to put a server to sleep", () => {
		expect(canSleep(server({ access: member("console.read") }))).toBe(false);
		expect(canSleep(server({ access: member("power") }))).toBe(true);
		expect(
			fleetActions(server({ access: member("settings", "files.read") }))
		).toEqual([]);
	});

	test("sleep always asks first, even for one server with nobody on", () => {
		expect(needsConfirm("sleep", 1, 0)).toBe(true);
	});

	test("the question says what sleep does and who is skipped", () => {
		const one = confirmCopy("sleep", [{ name: "Castle" }], 0);
		expect(one.title).toBe("Put Castle to sleep?");
		expect(one.confirmLabel).toBe("Put to sleep");
		expect(one.description).toContain("Your files are kept.");
		expect(one.description).toContain("address may change");
		const hosted = {
			location: "eastasia",
			name: "Hosted",
			staticIp: false,
		} as const;
		expect(confirmCopy("sleep", [hosted], 0).description).toEndWith(
			"Your files are kept and the address stays the same."
		);
		expect(confirmCopy("sleep", [hosted, hosted], 0).description).toEndWith(
			"Your files and addresses are kept."
		);
		const many = confirmCopy("sleep", [{ name: "a" }, { name: "b" }], 3, 1);
		expect(many.title).toBe("Put 2 servers to sleep?");
		expect(many.confirmLabel).toBe("Put 2 to sleep");
		expect(many.description).toStartWith(
			"3 players are online and will be disconnected."
		);
		expect(many.description).toEndWith(
			"1 selected server cannot sleep right now and will be left alone."
		);
		expect(many.description).not.toContain("hibernat");
	});
});

describe("moving servers to a group", () => {
	test("needs the settings permission, like renaming", () => {
		expect(canSetGroup(server({}))).toBe(true);
		expect(canSetGroup(server({ access: member("settings") }))).toBe(true);
		expect(canSetGroup(server({ access: member("power", "files.read") }))).toBe(
			false
		);
	});

	test("the toast says where they went", () => {
		expect(moveTitle("Lobby", 1)).toBe("Moved 1 server to Lobby");
		expect(moveTitle("Lobby", 3)).toBe("Moved 3 servers to Lobby");
		expect(moveTitle(null, 2)).toBe("Took 2 servers out of their group");
	});
});

describe("one result per server", () => {
	test("failures first with their reason, then done, then skipped", () => {
		const a = { id: "a", name: "Alpha" };
		const b = { id: "b", name: "Beta" };
		const c = { id: "c", name: "Gamma" };
		expect(
			bulkResultRows(
				{ failed: [{ error: "Agent offline", server: b }], ok: [a] },
				[c]
			)
		).toEqual([
			{ detail: "Agent offline", id: "b", name: "Beta", result: "failed" },
			{ detail: null, id: "a", name: "Alpha", result: "done" },
			{
				detail: "Did not apply to this server right now",
				id: "c",
				name: "Gamma",
				result: "skipped",
			},
		]);
	});

	test("a skip can say why", () => {
		const [row] = bulkResultRows(
			{ failed: [], ok: [] },
			[{ id: "x", name: "X" }],
			"No access"
		);
		expect(row?.detail).toBe("No access");
	});
});
