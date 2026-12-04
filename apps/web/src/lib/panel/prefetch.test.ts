/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	formatClientCapabilities,
	type GameServerDto,
} from "@alchemy/shared/api";
import { QueryClient } from "@tanstack/react-query";

import { apiRequestTarget } from "../api-request";
import { queryKeys } from "../query-keys";
import {
	guardShowsPage,
	readSignedInHint,
	SIGNED_IN_HINT_KEY,
	writeSignedInHint,
} from "../signed-in-hint";
import { TAB_PERMISSIONS } from "./access";
import {
	clearPlanHints,
	PLAN_HINT_PREFIX,
	parsePlanHint,
	readPlanHint,
	serializePlanHint,
	writePlanHint,
} from "./plan-hint";
import {
	createHoverIntent,
	PRELOADED_TABS,
	panelTabSegment,
	prefetchFilesDir,
	prefetchPanelTab,
	TABS_WITHOUT_PRELOAD,
	tabPrefetchPlan,
} from "./prefetch";
import { panelKeys } from "./queries";

function server(partial: Partial<GameServerDto> = {}): GameServerDto {
	return {
		agentConnected: true,
		autoHibernate: { enabled: true, idleMinutes: 15 },
		billing: { currentPeriodEnd: null, mode: "free", subscriptionId: null },
		connectAddress: "1.2.3.4:27015",
		createdAt: "2026-01-01T00:00:00.000Z",
		gameId: "tf2",
		hostname: null,
		id: "s1",
		ipv4: "1.2.3.4",
		ipv6: null,
		lastSeenAt: null,
		location: "fsn1",
		name: "Test",
		planId: "blaze",
		powerState: "running",
		slug: "abc123",
		status: "active",
		statusMessage: null,
		updatedAt: "2026-01-01T00:00:00.000Z",
		variables: {},
		...partial,
	};
}

const keys = (plan: { queryKey: readonly unknown[] }[]) =>
	plan.map((entry) => entry.queryKey.join("/"));

/** Wait (up to about a quarter second) for a prefetch to settle. */
async function until(done: () => boolean, tries = 50): Promise<void> {
	if (done() || tries === 0) {
		return;
	}
	await new Promise((resolve) => setTimeout(resolve, 5));
	await until(done, tries - 1);
}

/** Every capability this build sends (more games added `games-v8`). */
const CAPS = formatClientCapabilities();
const CAPS_QUERY = `caps=${encodeURIComponent(CAPS)}`;

describe("reads need no CORS preflight", () => {
	test("a GET carries the capabilities in the URL and no custom header", () => {
		const target = apiRequestTarget("GET", "/servers/s1");
		expect(target.url.endsWith(`/api/servers/s1?${CAPS_QUERY}`)).toBe(true);
		expect(target.headers).toEqual({});
	});

	test("an existing query string is extended, not replaced", () => {
		const target = apiRequestTarget("GET", "/servers/s1/files?path=a%2Fb");
		expect(
			target.url.endsWith(`/api/servers/s1/files?path=a%2Fb&${CAPS_QUERY}`)
		).toBe(true);
	});

	test("writes keep the header and a clean URL", () => {
		for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
			const target = apiRequestTarget(method, "/servers/s1");
			expect(target.url.endsWith("/api/servers/s1")).toBe(true);
			expect(target.headers).toEqual({
				"X-Alchemy-Client-Capabilities": CAPS,
			});
		}
	});
});

/** A Storage stand-in that keeps insertion order, like the browser's. */
function orderedStorage() {
	const items = new Map<string, string>();
	return {
		getItem: (key: string) => items.get(key) ?? null,
		items,
		key: (index: number) => [...items.keys()][index] ?? null,
		get length() {
			return items.size;
		},
		removeItem: (key: string) => {
			items.delete(key);
		},
		setItem: (key: string, value: string) => {
			items.set(key, value);
		},
	};
}

describe("every tab opens without a second wait", () => {
	// A new tab must say what it loads when it opens (a plan in prefetch.ts)
	// or be listed as loading nothing. Otherwise it would be the one tab that
	// shows placeholders after a click.
	test("each panel tab has a preload plan or needs none", () => {
		for (const segment of Object.keys(TAB_PERMISSIONS)) {
			const covered =
				PRELOADED_TABS.includes(segment) ||
				TABS_WITHOUT_PRELOAD.includes(segment);
			expect(`${segment}: ${covered}`).toBe(`${segment}: true`);
		}
	});

	test("no tab is in both lists, and no plan is for a tab that is gone", () => {
		for (const segment of PRELOADED_TABS) {
			expect(TABS_WITHOUT_PRELOAD).not.toContain(segment);
			expect(Object.keys(TAB_PERMISSIONS)).toContain(segment);
		}
	});
});

describe("what the browser remembers of a server", () => {
	test("a reload plans the whole tab from it, as with the real record", () => {
		const storage = orderedStorage();
		const real = server({ gameId: "minecraft-java", sftpEnabled: true });
		writePlanHint(real, storage);
		const hint = readPlanHint("s1", storage);
		expect(hint).toBeDefined();
		for (const tab of ["", "settings", "files", "players", "backups"]) {
			expect(keys(tabPrefetchPlan(tab, "s1", hint))).toEqual(
				keys(tabPrefetchPlan(tab, "s1", real))
			);
		}
		// Without it, a reload of Settings can ask for nothing ahead.
		expect(tabPrefetchPlan("settings", "s1", undefined)).toEqual([]);
	});

	test("it stores no name, address or setting", () => {
		const stored = serializePlanHint(
			server({
				connectAddress: "9.9.9.9:25565",
				ipv4: "9.9.9.9",
				name: "Secret name",
				variables: { RCON_PASSWORD: "hunter2" },
			})
		);
		for (const secret of ["Secret name", "9.9.9.9", "hunter2", "RCON"]) {
			expect(stored).not.toContain(secret);
		}
	});

	test("a member's permissions come back as stored", () => {
		const storage = orderedStorage();
		const member = server({
			access: { permissions: ["files.read"], role: "member" },
		});
		writePlanHint(member, storage);
		expect(readPlanHint("s1", storage)?.access).toEqual(member.access);
		expect(
			tabPrefetchPlan("settings", "s1", readPlanHint("s1", storage))
		).toEqual([]);
	});

	test("anything malformed counts as no hint", () => {
		expect(parsePlanHint("s1", null)).toBeUndefined();
		expect(parsePlanHint("s1", "not json")).toBeUndefined();
		expect(parsePlanHint("s1", "null")).toBeUndefined();
		expect(parsePlanHint("s1", '{"gameId":"tf2"}')).toBeUndefined();
		expect(
			parsePlanHint(
				"s1",
				'{"gameId":"tf2","status":"active","agentConnected":true,"access":"owner"}'
			)
		).toBeUndefined();
	});

	test("signing out forgets every server and nothing else", () => {
		const storage = orderedStorage();
		writePlanHint(server({ id: "s1" }), storage);
		writePlanHint(server({ id: "s2" }), storage);
		storage.setItem("theme", "dark");
		clearPlanHints(storage);
		expect([...storage.items.keys()]).toEqual(["theme"]);
		expect(readPlanHint("s1", storage)).toBeUndefined();
		expect(PLAN_HINT_PREFIX.endsWith(":")).toBe(true);
	});
});

describe("opening a folder", () => {
	test("its listing is loaded under the file manager's own key", async () => {
		const queryClient = new QueryClient();
		const asked: string[] = [];
		const realFetch = globalThis.fetch;
		globalThis.fetch = ((input: RequestInfo | URL) => {
			asked.push(String(input));
			return Promise.resolve(Response.json({ entries: [], path: "world" }));
		}) as typeof fetch;
		try {
			prefetchFilesDir(queryClient, "s1", "/world/");
			const key = panelKeys.files("s1", "world");
			await until(() => queryClient.getQueryData(key) !== undefined);
			expect(queryClient.getQueryData(key)).toEqual({
				entries: [],
				path: "world",
			});
			// Resting on the same folder again asks nothing new.
			prefetchFilesDir(queryClient, "s1", "world");
			expect(
				asked.filter((url) => url.includes("/servers/s1/files"))
			).toHaveLength(1);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});

describe("panel tab segment", () => {
	test("reads the tab from a panel path", () => {
		expect(panelTabSegment("/servers/s1", "s1")).toBe("");
		expect(panelTabSegment("/servers/s1/", "s1")).toBe("");
		expect(panelTabSegment("/servers/s1/files", "s1")).toBe("files");
		expect(panelTabSegment("/servers/s1/files/deep", "s1")).toBe("files");
	});

	test("another server or page is the overview, never a wrong tab", () => {
		expect(panelTabSegment("/servers/s10/files", "s1")).toBe("");
		expect(panelTabSegment("/dashboard", "s1")).toBe("");
	});
});

describe("tab prefetch plan", () => {
	test("before the server is known, only queries safe for any server", () => {
		expect(keys(tabPrefetchPlan("", "s1", undefined))).toEqual([
			panelKeys.jobs("s1").join("/"),
			panelKeys.metrics("s1", "24h").join("/"),
		]);
		expect(keys(tabPrefetchPlan("schedules", "s1", undefined))).toEqual([
			panelKeys.schedules("s1").join("/"),
		]);
		// These need the agent tunnel or the owner: wait for the server record.
		for (const tab of ["files", "backups", "mods", "players", "worlds"]) {
			expect(tabPrefetchPlan(tab, "s1", undefined)).toEqual([]);
		}
		expect(tabPrefetchPlan("settings", "s1", undefined)).toEqual([]);
	});

	test("the overview follows the range in the URL", () => {
		const plan = tabPrefetchPlan(
			"",
			"s1",
			undefined,
			new URLSearchParams("range=7d")
		);
		expect(keys(plan)).toContain(panelKeys.metrics("s1", "7d").join("/"));
	});

	test("a reachable server gets its agent tabs, a sleeping one does not", () => {
		expect(keys(tabPrefetchPlan("files", "s1", server()))).toEqual([
			panelKeys.files("s1", "").join("/"),
		]);
		expect(keys(tabPrefetchPlan("players", "s1", server()))).toEqual([
			panelKeys.players("s1").join("/"),
			panelKeys.playerLists("s1").join("/"),
		]);
		const asleep = server({ agentConnected: false, status: "hibernated" });
		for (const tab of ["files", "backups", "mods", "players", "worlds"]) {
			expect(tabPrefetchPlan(tab, "s1", asleep)).toEqual([]);
		}
		// Not needing the agent, these still load for a sleeping server.
		expect(tabPrefetchPlan("schedules", "s1", asleep)).toHaveLength(1);
	});

	test("a member gets nothing for tabs or cards they cannot see", () => {
		const member = server({
			access: { permissions: ["console.read"], role: "member" },
		});
		expect(tabPrefetchPlan("files", "s1", member)).toEqual([]);
		expect(tabPrefetchPlan("backups", "s1", member)).toEqual([]);
		expect(tabPrefetchPlan("settings", "s1", member)).toEqual([]);
	});

	test("the overview plans what its cards ask for, nothing more", () => {
		// An owner with the checklist still open: its two lists come along.
		expect(keys(tabPrefetchPlan("", "s1", server()))).toEqual([
			panelKeys.jobs("s1").join("/"),
			panelKeys.metrics("s1", "24h").join("/"),
			panelKeys.schedules("s1").join("/"),
			panelKeys.backups("s1").join("/"),
		]);
		// A server that never ran has no charts; asleep, no backup list.
		const queued = server({ agentConnected: false, status: "queued" });
		expect(keys(tabPrefetchPlan("", "s1", queued))).toEqual([
			panelKeys.jobs("s1").join("/"),
			panelKeys.schedules("s1").join("/"),
		]);
		// A member sees neither the checklist nor, without console access, the charts.
		const member = server({
			access: { permissions: ["files.read"], role: "member" },
		});
		expect(keys(tabPrefetchPlan("", "s1", member))).toEqual([
			panelKeys.jobs("s1").join("/"),
		]);
	});

	test("settings plans what its cards ask for, nothing more", () => {
		// An owner, SFTP off, no DNS zone: alert channels and the member list.
		expect(keys(tabPrefetchPlan("settings", "s1", server()))).toEqual([
			panelKeys.notifications("s1").join("/"),
			panelKeys.members("s1").join("/"),
		]);
		// SFTP on: the card shows the connection details.
		expect(
			keys(tabPrefetchPlan("settings", "s1", server({ sftpEnabled: true })))
		).toContain(panelKeys.sftp("s1").join("/"));
		// A DNS zone: the Address card lists the custom domains.
		const withZone = tabPrefetchPlan(
			"settings",
			"s1",
			server(),
			new URLSearchParams(),
			{ vanityDomains: true }
		);
		expect(keys(withZone)).toContain(panelKeys.domains("s1").join("/"));
		// A member who may change settings gets the settings cards' data, but
		// not the owner's member list.
		const manager = server({
			access: { permissions: ["settings"], role: "member" },
		});
		expect(keys(tabPrefetchPlan("settings", "s1", manager))).toEqual([
			panelKeys.notifications("s1").join("/"),
		]);
	});

	test("settings adds the version card for Minecraft Java only", () => {
		const minecraft = server({ gameId: "minecraft-java" });
		expect(keys(tabPrefetchPlan("settings", "s1", minecraft))).toContain(
			panelKeys.version("s1").join("/")
		);
		expect(keys(tabPrefetchPlan("settings", "s1", server()))).not.toContain(
			panelKeys.version("s1").join("/")
		);
	});

	test("unknown tabs plan nothing", () => {
		expect(tabPrefetchPlan("console", "s1", server())).toEqual([]);
		expect(tabPrefetchPlan("nope", "s1", undefined)).toEqual([]);
	});
});

describe("hover intent", () => {
	const wait = (ms: number) =>
		new Promise((resolve) => setTimeout(resolve, ms));

	test("a pointer that rests loads once, after the dwell", async () => {
		const seen: string[] = [];
		const intent = createHoverIntent((target: string) => seen.push(target), 10);
		intent.enter("files");
		expect(seen).toEqual([]);
		await wait(40);
		expect(seen).toEqual(["files"]);
	});

	test("a pointer sweeping across links loads only where it stops", async () => {
		const seen: string[] = [];
		const intent = createHoverIntent((target: string) => seen.push(target), 10);
		intent.enter("console");
		intent.cancel();
		intent.enter("files");
		intent.cancel();
		intent.enter("mods");
		await wait(40);
		expect(seen).toEqual(["mods"]);
	});

	test("focus or touch loads at once and replaces a pending hover", async () => {
		const seen: string[] = [];
		const intent = createHoverIntent((target: string) => seen.push(target), 10);
		intent.enter("files");
		intent.now("files");
		expect(seen).toEqual(["files"]);
		await wait(40);
		expect(seen).toEqual(["files"]);
	});
});

describe("prefetch never leaves an error behind", () => {
	test("a failed guess is dropped from the cache", async () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const realFetch = globalThis.fetch;
		globalThis.fetch = (() =>
			Promise.resolve(
				new Response(JSON.stringify({ error: { code: "x", message: "no" } }), {
					status: 409,
				})
			)) as unknown as typeof fetch;
		try {
			prefetchPanelTab(queryClient, "s1", "schedules", undefined);
			const key = panelKeys.schedules("s1");
			await until(() => queryClient.getQueryState(key) === undefined);
			expect(queryClient.getQueryState(key)).toBeUndefined();
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	test("a good answer stays for the tab to read", async () => {
		const queryClient = new QueryClient();
		const realFetch = globalThis.fetch;
		globalThis.fetch = (() =>
			Promise.resolve(
				new Response(JSON.stringify({ schedules: [] }), { status: 200 })
			)) as unknown as typeof fetch;
		try {
			prefetchPanelTab(queryClient, "s1", "schedules", undefined);
			const key = panelKeys.schedules("s1");
			await until(() => queryClient.getQueryData(key) !== undefined);
			expect(queryClient.getQueryData(key)).toEqual({ schedules: [] });
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});

describe("a follow-up query loads after the one it depends on", () => {
	/** Answers the version read and the release list; records the URLs asked for. */
	function stubFetch(type: string, asked: string[]): typeof fetch {
		return ((input: RequestInfo | URL) => {
			const url = String(input);
			asked.push(url);
			const body = url.includes("/catalog/minecraft/versions")
				? { latest: "1.21.4", versions: ["1.21.4"] }
				: { configured: "LATEST", lastRunVersion: null, type };
			return Promise.resolve(
				new Response(JSON.stringify(body), { status: 200 })
			);
		}) as unknown as typeof fetch;
	}

	test("Settings on Minecraft: the release list of the server's software", async () => {
		const queryClient = new QueryClient();
		const realFetch = globalThis.fetch;
		const asked: string[] = [];
		globalThis.fetch = stubFetch("PAPER", asked);
		try {
			const member = server({
				access: { permissions: ["settings"], role: "member" },
				gameId: "minecraft-java",
			});
			prefetchPanelTab(queryClient, "s1", "settings", member);
			const key = queryKeys.minecraftVersions("PAPER", false);
			await until(() => queryClient.getQueryData(key) !== undefined);
			expect(queryClient.getQueryData(key)).toEqual({
				latest: "1.21.4",
				versions: ["1.21.4"],
			});
			expect(
				asked.filter((url) => url.includes("/catalog/minecraft/versions"))
			).toHaveLength(1);
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	test("a modpack server picks its own version: no release list", async () => {
		const queryClient = new QueryClient();
		const realFetch = globalThis.fetch;
		const asked: string[] = [];
		globalThis.fetch = stubFetch("MODRINTH", asked);
		try {
			const member = server({
				access: { permissions: ["settings"], role: "member" },
				gameId: "minecraft-java",
			});
			prefetchPanelTab(queryClient, "s1", "settings", member);
			await until(
				() => queryClient.getQueryData(panelKeys.version("s1")) !== undefined
			);
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(
				asked.filter((url) => url.includes("/catalog/minecraft/versions"))
			).toHaveLength(0);
		} finally {
			globalThis.fetch = realFetch;
		}
	});
});

describe("signed-in hint", () => {
	function memoryStorage() {
		const values = new Map<string, string>();
		return {
			getItem: (key: string) => values.get(key) ?? null,
			removeItem: (key: string) => {
				values.delete(key);
			},
			setItem: (key: string, value: string) => {
				values.set(key, value);
			},
		};
	}

	test("is written on a confirmed session and cleared without one", () => {
		const storage = memoryStorage();
		expect(readSignedInHint(storage)).toBe(false);
		writeSignedInHint(true, storage);
		expect(storage.getItem(SIGNED_IN_HINT_KEY)).toBe("1");
		expect(readSignedInHint(storage)).toBe(true);
		writeSignedInHint(false, storage);
		expect(readSignedInHint(storage)).toBe(false);
	});

	test("broken or missing storage reads as no hint", () => {
		expect(readSignedInHint(null)).toBe(false);
		const broken = {
			getItem: () => {
				throw new Error("denied");
			},
			removeItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("denied");
			},
		};
		expect(readSignedInHint(broken)).toBe(false);
		expect(() => writeSignedInHint(true, broken)).not.toThrow();
	});

	test("the page shows early only while the check is pending", () => {
		const show = guardShowsPage;
		expect(show({ hinted: true, isPending: true, signedIn: false })).toBe(true);
		expect(show({ hinted: false, isPending: true, signedIn: false })).toBe(
			false
		);
		// A finished check without a session never shows the page, hint or not.
		expect(show({ hinted: true, isPending: false, signedIn: false })).toBe(
			false
		);
		expect(show({ hinted: false, isPending: false, signedIn: true })).toBe(
			true
		);
	});
});
