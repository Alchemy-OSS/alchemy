import { describe, expect, test } from "bun:test";

import type { GameServerDto } from "@alchemy/shared/api";

import { availableActions } from "@/components/server-power-actions";

import {
	fleetBucket,
	filterServers,
	matchesInOtherStatuses,
	statusCounts,
} from "./dashboard";
import {
	bulkActionCounts,
	bulkSummary,
	bulkTargets,
	confirmCopy,
	needsConfirm,
	resolveRowAction,
	runBulk,
} from "./dashboard-bulk";
import {
	collapseKey,
	DashboardPrefsStore,
	DEFAULT_PREFS,
	FLEET_SHORTCUTS,
	fleetKeyCommand,
	groupServers,
	LEGACY_VIEW_STORAGE_KEY,
	memoryUseText,
	moveCursor,
	nextSort,
	PREFS_STORAGE_KEY,
	parsePrefs,
	plainStatusLabel,
	playersText,
	pruneSelected,
	selectionState,
	selectRange,
	sortDirLabel,
	sortServers,
	toggleCollapsed,
	togglePinned,
	toggleSelected,
	visibleRowIds,
} from "./dashboard-fleet";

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

/** A fleet of seven servers in every state the dashboard knows. */
const FLEET: GameServerDto[] = [
	server({
		createdAt: "2026-01-05T00:00:00.000Z",
		id: "smp10",
		lastSeenAt: "2026-03-01T10:00:00.000Z",
		name: "smp-10",
	}),
	server({
		createdAt: "2026-01-02T00:00:00.000Z",
		id: "smp2",
		lastSeenAt: "2026-03-03T10:00:00.000Z",
		name: "smp-2",
	}),
	server({
		gameId: "cs2",
		id: "cs",
		location: "hel1",
		name: "Arena",
		powerState: "stopped",
	}),
	server({
		gameId: "tf2",
		id: "tf",
		location: "hel1",
		name: "2fort",
		powerState: null,
		status: "hibernated",
	}),
	server({
		gameId: "tf2",
		id: "tfcrash",
		name: "Badwater",
		powerState: "crashed",
	}),
	server({
		id: "new",
		name: "Fresh",
		powerState: null,
		status: "provisioning",
	}),
	server({
		id: "boot",
		name: "Booting",
		powerState: "starting",
	}),
];

const ids = (list: readonly { id: string }[]) => list.map((entry) => entry.id);

describe("status buckets and counts", () => {
	test("every server is in exactly one bucket", () => {
		expect(FLEET.map(fleetBucket)).toEqual([
			"running",
			"running",
			"stopped",
			"sleeping",
			"attention",
			"busy",
			"busy",
		]);
	});

	test("the chip counts add up to the total", () => {
		const counts = statusCounts(FLEET);
		expect(counts).toEqual({
			all: 7,
			attention: 1,
			busy: 2,
			running: 2,
			sleeping: 1,
			stopped: 1,
		});
		expect(
			counts.attention +
				counts.busy +
				counts.running +
				counts.sleeping +
				counts.stopped
		).toBe(counts.all);
	});

	test("the status filter uses the same buckets as the counts", () => {
		const counts = statusCounts(FLEET);
		for (const status of [
			"running",
			"sleeping",
			"stopped",
			"attention",
			"busy",
		] as const) {
			expect(filterServers(FLEET, { q: "", status })).toHaveLength(
				counts[status]
			);
		}
	});

	test("an empty result says how many match with the filter off", () => {
		expect(matchesInOtherStatuses(FLEET, { q: "smp", status: "stopped" })).toBe(
			2
		);
		expect(matchesInOtherStatuses(FLEET, { q: "smp", status: "all" })).toBe(0);
	});
});

describe("display settings", () => {
	test("defaults when nothing is stored", () => {
		expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
	});

	test("a damaged value falls back to the defaults", () => {
		expect(parsePrefs("{not json")).toEqual(DEFAULT_PREFS);
		expect(parsePrefs("[1,2]")).toEqual(DEFAULT_PREFS);
		expect(
			parsePrefs(
				JSON.stringify({ group: "colour", pinned: "x", sortKey: 3, view: 1 })
			)
		).toEqual(DEFAULT_PREFS);
	});

	test("keeps valid settings and drops duplicate or odd ids", () => {
		const prefs = parsePrefs(
			JSON.stringify({
				collapsed: ["game:tf2"],
				group: "game",
				pinned: ["a", "a", 4, "b"],
				sortDir: "desc",
				sortKey: "players",
				status: "running",
				view: "compact",
			})
		);
		expect(prefs).toEqual({
			collapsed: ["game:tf2"],
			group: "game",
			pinned: ["a", "b"],
			sortDir: "desc",
			sortKey: "players",
			status: "running",
			view: "compact",
		});
	});

	test("a sort without a direction starts in its natural one", () => {
		expect(parsePrefs(JSON.stringify({ sortKey: "created" })).sortDir).toBe(
			"desc"
		);
	});

	test("the view saved before the other settings existed is kept", () => {
		expect(parsePrefs(null, "grid").view).toBe("grid");
		expect(parsePrefs(JSON.stringify({ view: "list" }), "grid").view).toBe(
			"list"
		);
		expect(parsePrefs(null, "table").view).toBe("list");
	});

	test("choosing the same sort again flips it, another starts fresh", () => {
		expect(nextSort({ sortDir: "asc", sortKey: "name" }, "name")).toEqual({
			sortDir: "desc",
			sortKey: "name",
		});
		expect(nextSort({ sortDir: "asc", sortKey: "name" }, "players")).toEqual({
			sortDir: "desc",
			sortKey: "players",
		});
	});

	test("every sort direction has words", () => {
		expect(sortDirLabel("name", "asc")).toBe("A to Z");
		expect(sortDirLabel("players", "desc")).toBe("Most first");
		expect(sortDirLabel("created", "asc")).toBe("Oldest first");
		expect(sortDirLabel("status", "asc")).toBe("Problems first");
	});

	test("pinning toggles and forgets servers that are gone", () => {
		expect(togglePinned(["a"], "b")).toEqual(["a", "b"]);
		expect(togglePinned(["a", "b"], "a")).toEqual(["b"]);
		expect(togglePinned(["gone", "a"], "b", new Set(["a", "b"]))).toEqual([
			"a",
			"b",
		]);
	});

	test("collapsing a group toggles", () => {
		expect(toggleCollapsed([], "game:tf2")).toEqual(["game:tf2"]);
		expect(toggleCollapsed(["game:tf2"], "game:tf2")).toEqual([]);
	});
});

function memoryStorage(initial: Record<string, string> = {}) {
	const data = new Map(Object.entries(initial));
	return {
		data,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => {
			data.set(key, value);
		},
	};
}

describe("DashboardPrefsStore", () => {
	test("reads, saves and tells its listeners", () => {
		const storage = memoryStorage({ [LEGACY_VIEW_STORAGE_KEY]: "grid" });
		const store = new DashboardPrefsStore(storage);
		expect(store.getSnapshot().view).toBe("grid");
		let calls = 0;
		const stop = store.subscribe(() => {
			calls += 1;
		});
		store.update({ group: "game" });
		expect(calls).toBe(1);
		expect(store.getSnapshot().group).toBe("game");
		expect(JSON.parse(storage.data.get(PREFS_STORAGE_KEY) ?? "{}").group).toBe(
			"game"
		);
		// No change: no write, no render.
		store.update({ group: "game" });
		expect(calls).toBe(1);
		store.update((prefs) => ({ pinned: [...prefs.pinned, "s1"] }));
		expect(store.getSnapshot().pinned).toEqual(["s1"]);
		stop();
		store.update({ group: "none" });
		expect(calls).toBe(2);
	});

	test("works without storage and when storage throws", () => {
		const none = new DashboardPrefsStore(null);
		none.update({ view: "compact" });
		expect(none.getSnapshot().view).toBe("compact");
		const broken = new DashboardPrefsStore({
			getItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("full");
			},
		});
		expect(broken.getSnapshot()).toEqual(DEFAULT_PREFS);
		broken.update({ sortKey: "game" });
		expect(broken.getSnapshot().sortKey).toBe("game");
	});

	test("picks up settings saved by another tab", () => {
		const storage = memoryStorage();
		const store = new DashboardPrefsStore(storage);
		let calls = 0;
		store.subscribe(() => {
			calls += 1;
		});
		store.reload();
		expect(calls).toBe(0);
		storage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ view: "grid" }));
		store.reload();
		expect(calls).toBe(1);
		expect(store.getSnapshot().view).toBe("grid");
	});
});

describe("sorting", () => {
	test("names sort the way people read them", () => {
		expect(ids(sortServers(FLEET, { dir: "asc", key: "name" }))).toEqual([
			"tf",
			"cs",
			"tfcrash",
			"boot",
			"new",
			"smp2",
			"smp10",
		]);
		expect(ids(sortServers(FLEET, { dir: "desc", key: "name" }))[0]).toBe(
			"smp10"
		);
	});

	test("does not change the list it was given", () => {
		const before = ids(FLEET);
		sortServers(FLEET, { dir: "desc", key: "name" });
		expect(ids(FLEET)).toEqual(before);
	});

	test("status puts problems first, ties by name", () => {
		expect(ids(sortServers(FLEET, { dir: "asc", key: "status" }))).toEqual([
			"tfcrash",
			"boot",
			"new",
			"smp2",
			"smp10",
			"tf",
			"cs",
		]);
	});

	test("game sorts by game, then name", () => {
		expect(ids(sortServers(FLEET, { dir: "asc", key: "game" }))).toEqual([
			"cs",
			"boot",
			"new",
			"smp2",
			"smp10",
			"tf",
			"tfcrash",
		]);
	});

	test("players: most first, servers without a count last either way", () => {
		const online: Record<string, number> = { smp10: 12, smp2: 3 };
		const playersOnline = (id: string) => online[id] ?? null;
		const desc = ids(
			sortServers(FLEET, { dir: "desc", key: "players", playersOnline })
		);
		expect(desc.slice(0, 2)).toEqual(["smp10", "smp2"]);
		const asc = ids(
			sortServers(FLEET, { dir: "asc", key: "players", playersOnline })
		);
		expect(asc.slice(0, 2)).toEqual(["smp2", "smp10"]);
		expect(asc).toHaveLength(FLEET.length);
	});

	test("last active and created sort by time", () => {
		expect(
			ids(sortServers(FLEET, { dir: "desc", key: "active" })).slice(0, 2)
		).toEqual(["smp2", "smp10"]);
		expect(ids(sortServers(FLEET, { dir: "desc", key: "created" }))[0]).toBe(
			"smp10"
		);
	});

	test("pinned servers come first whatever the sort", () => {
		const sorted = ids(
			sortServers(FLEET, {
				dir: "asc",
				key: "name",
				pinned: new Set(["smp10", "cs"]),
			})
		);
		expect(sorted.slice(0, 2)).toEqual(["cs", "smp10"]);
		expect(sorted[2]).toBe("tf");
	});
});

describe("grouping", () => {
	const sorted = sortServers(FLEET, { dir: "asc", key: "name" });

	test("no grouping is one unnamed group", () => {
		const groups = groupServers(sorted, "none");
		expect(groups).toHaveLength(1);
		expect(groups[0]?.label).toBe("");
		expect(ids(groups[0]?.servers ?? [])).toEqual(ids(sorted));
		expect(groupServers([], "none")).toEqual([]);
	});

	test("by game: groups in name order, rows keep the sort", () => {
		const groups = groupServers(sorted, "game");
		expect(groups.map((group) => group.id)).toEqual([
			"cs2",
			"minecraft-java",
			"tf2",
		]);
		expect(ids(groups[1]?.servers ?? [])).toEqual([
			"boot",
			"new",
			"smp2",
			"smp10",
		]);
	});

	test("by status: problems first", () => {
		expect(groupServers(sorted, "status").map((group) => group.id)).toEqual([
			"attention",
			"busy",
			"running",
			"sleeping",
			"stopped",
		]);
	});

	test("by location", () => {
		const groups = groupServers(sorted, "location");
		expect(groups.map((group) => group.id).sort()).toEqual(["fsn1", "hel1"]);
		expect(groups.reduce((sum, group) => sum + group.servers.length, 0)).toBe(
			FLEET.length
		);
	});

	test("pinned servers get their own first group", () => {
		const groups = groupServers(sorted, "game", new Set(["tf"]));
		expect(groups[0]?.id).toBe("pinned");
		expect(ids(groups[0]?.servers ?? [])).toEqual(["tf"]);
		expect(ids(groups.at(-1)?.servers ?? [])).toEqual(["tfcrash"]);
	});

	test("collapsed groups leave the rows on screen", () => {
		const groups = groupServers(sorted, "game");
		expect(visibleRowIds(groups, "game", [])).toEqual(ids(sorted.slice(0, 0)).concat(["cs", "boot", "new", "smp2", "smp10", "tf", "tfcrash"]));
		expect(
			visibleRowIds(groups, "game", [collapseKey("game", "minecraft-java")])
		).toEqual(["cs", "tf", "tfcrash"]);
		// A collapse saved for another grouping does not hide anything here.
		expect(
			visibleRowIds(groups, "game", [collapseKey("status", "tf2")])
		).toHaveLength(FLEET.length);
		expect(
			visibleRowIds(groupServers(sorted, "none"), "none", ["none:all"])
		).toHaveLength(FLEET.length);
	});
});

describe("row cursor and selection", () => {
	const rows = ["a", "b", "c", "d"];

	test("the cursor starts at an end and stops at the edges", () => {
		expect(moveCursor(rows, null, 1)).toBe("a");
		expect(moveCursor(rows, null, -1)).toBe("d");
		expect(moveCursor(rows, "a", 1)).toBe("b");
		expect(moveCursor(rows, "d", 1)).toBe("d");
		expect(moveCursor(rows, "a", -1)).toBe("a");
		expect(moveCursor(rows, "gone", 1)).toBe("a");
		expect(moveCursor([], "a", 1)).toBeNull();
	});

	test("toggle adds and removes without touching the old set", () => {
		const start = new Set(["a"]);
		expect([...toggleSelected(start, "b")]).toEqual(["a", "b"]);
		expect([...toggleSelected(start, "a")]).toEqual([]);
		expect([...start]).toEqual(["a"]);
	});

	test("shift click selects the range from the anchor, either way", () => {
		expect([...selectRange(new Set(["a"]), rows, "a", "c")]).toEqual([
			"a",
			"b",
			"c",
		]);
		expect([...selectRange(new Set(["d"]), rows, "d", "b")].sort()).toEqual([
			"b",
			"c",
			"d",
		]);
	});

	test("shift click on a selected row clears the range", () => {
		expect([...selectRange(new Set(rows), rows, "a", "c")]).toEqual(["d"]);
	});

	test("without an anchor shift click is a plain toggle", () => {
		expect([...selectRange(new Set(), rows, null, "c")]).toEqual(["c"]);
		expect([...selectRange(new Set(), rows, "gone", "c")]).toEqual(["c"]);
	});

	test("deleted servers leave the selection", () => {
		const selected = new Set(["a", "gone"]);
		expect([...pruneSelected(selected, new Set(rows))]).toEqual(["a"]);
		const same = new Set(["a"]);
		expect(pruneSelected(same, new Set(rows))).toBe(same);
	});

	test("all, some or none of the rows on screen", () => {
		expect(selectionState(new Set(), rows)).toBe("none");
		expect(selectionState(new Set(["a"]), rows)).toBe("some");
		expect(selectionState(new Set(rows), rows)).toBe("all");
		// Selected rows that a filter hides do not count.
		expect(selectionState(new Set(["hidden"]), rows)).toBe("none");
		expect(selectionState(new Set(), [])).toBe("none");
	});
});

describe("keyboard", () => {
	const key = (
		value: string,
		mods: Partial<{
			altKey: boolean;
			ctrlKey: boolean;
			metaKey: boolean;
			shiftKey: boolean;
		}> = {}
	) =>
		fleetKeyCommand({
			altKey: false,
			ctrlKey: false,
			key: value,
			metaKey: false,
			shiftKey: false,
			...mods,
		});

	test("J, K and the arrows move; shift extends the selection", () => {
		expect(key("j")).toEqual({ delta: 1, extend: false, type: "move" });
		expect(key("ArrowUp")).toEqual({ delta: -1, extend: false, type: "move" });
		expect(key("J", { shiftKey: true })).toEqual({
			delta: 1,
			extend: true,
			type: "move",
		});
	});

	test("letters act on the row", () => {
		expect(key("Enter")).toEqual({ type: "open" });
		expect(key("o")).toEqual({ type: "open" });
		expect(key("c")).toEqual({ type: "console" });
		expect(key("a")).toEqual({ type: "copyAddress" });
		expect(key("s")).toEqual({ action: "start", type: "power" });
		expect(key("r")).toEqual({ action: "restart", type: "power" });
		expect(key("t")).toEqual({ action: "stop", type: "power" });
		expect(key("p")).toEqual({ type: "pin" });
		expect(key("x")).toEqual({ type: "select" });
		expect(key("/")).toEqual({ type: "search" });
		expect(key("Escape")).toEqual({ type: "escape" });
	});

	test("Ctrl or Cmd + A selects all; other combinations are not ours", () => {
		expect(key("a", { ctrlKey: true })).toEqual({ type: "selectAll" });
		expect(key("a", { metaKey: true })).toEqual({ type: "selectAll" });
		expect(key("r", { ctrlKey: true })).toBeNull();
		expect(key("s", { metaKey: true })).toBeNull();
		expect(key("s", { altKey: true })).toBeNull();
		expect(key("R", { shiftKey: true })).toBeNull();
		expect(key("k", { ctrlKey: true })).toBeNull();
		expect(key("?")).toBeNull();
		expect(key("g")).toBeNull();
	});

	test("the overview lists every shortcut once", () => {
		const labels = FLEET_SHORTCUTS.map((item) => item.label);
		expect(new Set(labels).size).toBe(labels.length);
		expect(labels.join(" ")).not.toContain("ibernat");
	});
});

describe("row details", () => {
	test("servers sleep", () => {
		expect(plainStatusLabel("Hibernated")).toBe("Asleep");
		expect(plainStatusLabel("Hibernating")).toBe("Going to sleep");
		expect(plainStatusLabel("Running")).toBe("Running");
	});

	test("memory and players as short text", () => {
		expect(
			memoryUseText({ memoryBytes: 1.25 * 1024 ** 3, memoryLimitBytes: 4 * 1024 ** 3 })
		).toBe("1.3 / 4 GB");
		expect(memoryUseText({ memoryBytes: 5, memoryLimitBytes: 0 })).toBeNull();
		expect(memoryUseText(null)).toBeNull();
		expect(playersText({ max: 20, online: 3 })).toBe("3 / 20");
		expect(playersText(null)).toBeNull();
	});
});

describe("bulk power actions", () => {
	const byId = new Map(FLEET.map((entry) => [entry.id, entry]));
	const pick = (...wanted: string[]) =>
		wanted.map((id) => byId.get(id) as GameServerDto);

	test("an action only goes to the servers it applies to", () => {
		const selection = pick("smp10", "smp2", "cs", "tf", "new");
		const stop = bulkTargets(selection, "stop", availableActions);
		expect(ids(stop.targets)).toEqual(["smp10", "smp2"]);
		expect(ids(stop.skipped)).toEqual(["cs", "tf", "new"]);
		expect(ids(bulkTargets(selection, "start", availableActions).targets)).toEqual(
			["cs"]
		);
		expect(ids(bulkTargets(selection, "wake", availableActions).targets)).toEqual(
			["tf"]
		);
	});

	test("the buttons show how many servers each action reaches", () => {
		expect(bulkActionCounts(FLEET, availableActions)).toEqual({
			restart: 2,
			// Sleep is added by the dashboard (`withSleep`), not by availableActions.
			sleep: 0,
			// Stopped and crashed can start; "starting" can only be stopped.
			start: 2,
			stop: 3,
			wake: 1,
		});
	});

	test("a member without the power permission is never a target", () => {
		const shared = server({
			access: { permissions: ["console.read"], role: "member" },
			id: "shared",
		});
		expect(availableActions(shared)).toEqual([]);
		expect(
			bulkTargets([shared, ...pick("smp2")], "stop", availableActions).targets
		).toHaveLength(1);
	});

	test("S from the keyboard starts or wakes", () => {
		expect(resolveRowAction("start", ["start"])).toBe("start");
		expect(resolveRowAction("start", ["wake"])).toBe("wake");
		expect(resolveRowAction("start", ["restart", "stop"])).toBeNull();
		expect(resolveRowAction("stop", ["restart", "stop"])).toBe("stop");
		expect(resolveRowAction("restart", ["start"])).toBeNull();
	});

	test("asks before stopping or restarting several, or one with players", () => {
		expect(needsConfirm("stop", 2, 0)).toBe(true);
		expect(needsConfirm("restart", 1, 4)).toBe(true);
		expect(needsConfirm("restart", 1, 0)).toBe(false);
		expect(needsConfirm("start", 9, 0)).toBe(false);
		expect(needsConfirm("wake", 9, 0)).toBe(false);
	});

	test("the question names the server or the count, and the players", () => {
		expect(confirmCopy("stop", [{ name: "Castle" }], 2)).toEqual({
			confirmLabel: "Stop",
			description: "2 players are online and will be disconnected.",
			title: "Stop Castle?",
		});
		const many = confirmCopy(
			"restart",
			[{ name: "a" }, { name: "b" }, { name: "c" }],
			0,
			2
		);
		expect(many.title).toBe("Restart 3 servers?");
		expect(many.confirmLabel).toBe("Restart 3");
		expect(many.description).toBe(
			"Players cannot join while they restart. 2 selected servers cannot restart right now and will be left alone."
		);
		expect(confirmCopy("restart", [{ name: "a" }], 1).description).toBe(
			"1 player is online and will be disconnected while it restarts."
		);
	});

	test("runs a few at a time and one failure does not stop the rest", async () => {
		const targets = pick("smp10", "smp2", "cs", "tf", "tfcrash", "boot");
		let active = 0;
		let peak = 0;
		const progress: number[] = [];
		const outcome = await runBulk(
			targets,
			async (entry) => {
				active += 1;
				peak = Math.max(peak, active);
				await new Promise((resolve) => setTimeout(resolve, 1));
				active -= 1;
				if (entry.id === "cs") {
					throw new Error("Agent offline");
				}
			},
			{
				concurrency: 2,
				onProgress: (done) => progress.push(done),
			}
		);
		expect(peak).toBe(2);
		expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
		expect(ids(outcome.ok)).toEqual(["smp10", "smp2", "tf", "tfcrash", "boot"]);
		expect(outcome.failed).toEqual([
			{ error: "Agent offline", server: byId.get("cs") as GameServerDto },
		]);
	});

	test("no targets is an empty result, not a hang", async () => {
		expect(await runBulk([], () => Promise.resolve())).toEqual({
			failed: [],
			ok: [],
		});
	});

	test("odd errors still get words", async () => {
		const outcome = await runBulk([{ name: "a" }], () =>
			Promise.reject("nope")
		);
		expect(outcome.failed[0]?.error).toBe("Something went wrong");
		const custom = await runBulk([{ name: "a" }], () => Promise.reject("nope"), {
			describeError: () => "Try again",
		});
		expect(custom.failed[0]?.error).toBe("Try again");
	});

	test("the result fits in one line", () => {
		const named = (name: string) => ({ name });
		expect(
			bulkSummary("restart", {
				failed: [],
				ok: [named("a"), named("b"), named("c")],
			})
		).toEqual({ detail: null, ok: true, title: "3 restarted" });
		expect(
			bulkSummary("stop", {
				failed: [{ error: "Agent offline", server: named("Castle") }],
				ok: [named("a")],
			})
		).toEqual({
			detail: "Castle: Agent offline",
			ok: false,
			title: "1 stopped, 1 failed: Castle",
		});
		const failed = ["a", "b", "c", "d", "e"].map((name) => ({
			error: "x",
			server: named(name),
		}));
		expect(bulkSummary("start", { failed, ok: [] }).title).toBe(
			"5 failed: a, b, c and 2 more"
		);
	});
});
