/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { ServerStatusSchema } from "@alchemy/shared/api";
import { PowerStateSchema } from "@alchemy/shared/protocol";

import { apiRequestTarget } from "@/lib/api-request";
import { PREFS_STORAGE_KEY } from "@/lib/dashboard-fleet";
import { EARLY_RESPONSES_KEY } from "@/lib/early-responses";
import {
	EARLY_VIEW_KEY,
	earlyViewShown,
	endEarlyView,
	onEarlyViewChange,
	takeEarlyConsole,
} from "@/lib/early-view";
import { POWER_VIEWS, STATUS_VIEWS } from "@/lib/server-status";

import { EARLY_MARKUP } from "./markup";
import { EARLY_CONSOLE_LINES, EARLY_VIEW } from "./script";

const SERVER_ID = "6b340f4c249f144d16336e0d";
const SLOT_USE = /(?:slot|put)\((?:node|root|row),"(\w+)"/g;
const SLOT = /data-early="(\w+)"/g;

const names = (text: string, pattern: RegExp): Set<string> =>
	new Set(Array.from(text.matchAll(pattern), ([, name]) => name ?? ""));

/** Runs the page's script without the element it draws in. */
function run(pathname: string, { early = true, prefs = "" } = {}) {
	const asked: string[] = [];
	let read = 0;
	const answer = {
		clone: () => {
			read += 1;
			return Response.json({ servers: [] });
		},
	};
	const page: Record<string, unknown> = early
		? {
				[EARLY_RESPONSES_KEY]: {
					url: { at: 0, response: Promise.resolve(answer) },
				},
			}
		: {};
	new Function(
		"localStorage",
		"location",
		"window",
		"document",
		"fetch",
		EARLY_VIEW
	)(
		{ getItem: (key: string) => (key === PREFS_STORAGE_KEY && prefs) || null },
		{ pathname, search: "" },
		page,
		{ getElementById: () => null },
		(url: string) => {
			asked.push(url);
			return Promise.resolve(Response.json({ lines: ["one"] }));
		}
	);
	return { asked, page, reads: () => read };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("EARLY_VIEW", () => {
	test("cannot end the script element it stands in", () => {
		expect(EARLY_VIEW).not.toContain("</");
		expect(EARLY_VIEW).not.toContain("<!--");
	});

	test("fills only elements that the markup has", () => {
		const have = names(Object.values(EARLY_MARKUP).join(""), SLOT);
		const used = names(EARLY_VIEW, SLOT_USE);
		expect(used.size).toBeGreaterThan(5);
		expect([...used].filter((name) => !have.has(name))).toEqual([]);
	});

	test("knows every state of a server", () => {
		expect(Object.keys(STATUS_VIEWS).sort()).toEqual(
			[...ServerStatusSchema.options].sort()
		);
		expect(Object.keys(POWER_VIEWS).sort()).toEqual(
			[...PowerStateSchema.options].sort()
		);
	});

	test("does nothing without an early request (signed out)", async () => {
		const { asked, page } = run(`/servers/${SERVER_ID}/console`, {
			early: false,
		});
		await settled();
		expect(asked).toEqual([]);
		expect(page[EARLY_VIEW_KEY]).toBeUndefined();
	});

	test("asks for the lines on the console only, and keeps them", async () => {
		expect(run("/dashboard").asked).toEqual([]);
		expect(run(`/servers/${SERVER_ID}`).asked).toEqual([]);
		const { asked, page } = run(`/servers/${SERVER_ID}/console`);
		expect(asked).toEqual([
			apiRequestTarget(
				"GET",
				`/servers/${SERVER_ID}/console?lines=${EARLY_CONSOLE_LINES}`
			).url,
		]);
		await settled();
		expect(page[EARLY_VIEW_KEY]).toEqual({ lines: ["one"], server: SERVER_ID });
	});

	test("leaves a list with other display settings to the page", async () => {
		const plain = run("/dashboard", { prefs: '{"sortDir":"desc"}' });
		const grid = run("/dashboard", { prefs: '{"view":"grid"}' });
		const grouped = run("/dashboard", { prefs: '{"group":"game"}' });
		await settled();
		expect([plain, grid, grouped].map(({ reads }) => reads())).toEqual([
			1, 0, 0,
		]);
	});
});

describe("the early view", () => {
	const page = globalThis as unknown as Record<string, unknown>;

	test("ends once and tells the page", () => {
		let told = 0;
		const stop = onEarlyViewChange(() => {
			told += 1;
		});
		page[EARLY_VIEW_KEY] = { shown: true };
		expect(earlyViewShown()).toBe(true);
		endEarlyView();
		endEarlyView();
		expect(earlyViewShown()).toBe(false);
		expect(told).toBe(1);
		stop();
	});

	test("hands its lines to the console of the same server, once", () => {
		page[EARLY_VIEW_KEY] = { lines: ["one"], server: SERVER_ID };
		expect(takeEarlyConsole("another")).toBeNull();
		expect(takeEarlyConsole(SERVER_ID)).toEqual(["one"]);
		expect(takeEarlyConsole(SERVER_ID)).toBeNull();
	});
});
