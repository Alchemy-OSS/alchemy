/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	CRASH_BANNER_WINDOW_MS,
	type CrashSummaryDto,
	explainCrashPrompt,
	MAX_CRASH_INCIDENTS_PER_SERVER,
} from "@alchemy/shared/crashes";

import {
	addDismissed,
	assistantAvailable,
	crashActionTarget,
	crashBannerView,
	crashDismissKey,
	crashOccurrencesLabel,
	explainCrashHref,
	parseDismissed,
} from "./panel/crashes";
import { BASE } from "./v7-web-fixtures";

const NOW = Date.parse("2026-10-25T12:00:00Z");

function crash(overrides: Partial<CrashSummaryDto> = {}): CrashSummaryDto {
	return {
		action: "plan",
		at: new Date(NOW - 2 * 60_000).toISOString(),
		id: "inc1",
		lastAt: new Date(NOW - 2 * 60_000).toISOString(),
		state: "crashed",
		titles: ["Out of memory"],
		...overrides,
	};
}

function banner(
	lastCrash: CrashSummaryDto | null | undefined,
	overrides: Partial<Parameters<typeof crashBannerView>[0]> = {}
) {
	return crashBannerView({
		basePath: BASE,
		dismissed: new Set(),
		gameId: "minecraft-java",
		lastCrash,
		now: NOW,
		powerState: "running",
		...overrides,
	});
}

describe("crash banner view model", () => {
	test("recent crash shows the cause and the plan action", () => {
		const view = banner(crash());
		expect(view?.title).toBe("Crashed 2 minutes ago: Out of memory");
		expect(view?.action).toEqual({
			href: `${BASE}/settings#plan`,
			label: "Change plan",
			permission: "billing",
		});
		expect(view?.detailsHref).toBe(`${BASE}/activity#crashes`);
	});

	test("unknown cause: no action, title without a cause", () => {
		const view = banner(crash({ action: undefined, titles: [] }));
		expect(view?.title).toBe("Crashed 2 minutes ago");
		expect(view?.action).toBeNull();
	});

	test("crash loop wording", () => {
		expect(banner(crash({ state: "crash_loop" }))?.title).toStartWith(
			"Crash loop 2 minutes ago"
		);
	});

	test("window: hidden after CRASH_BANNER_WINDOW_MS unless still crashed", () => {
		const old = crash({
			lastAt: new Date(NOW - CRASH_BANNER_WINDOW_MS - 1000).toISOString(),
		});
		expect(banner(old)).toBeNull();
		expect(banner(old, { powerState: "crashed" })).not.toBeNull();
		const edge = crash({
			lastAt: new Date(NOW - CRASH_BANNER_WINDOW_MS).toISOString(),
		});
		expect(banner(edge)).not.toBeNull();
	});

	test("no lastCrash (older API or none) hides it", () => {
		expect(banner(undefined)).toBeNull();
		expect(banner(null, { powerState: "crashed" })).toBeNull();
	});

	test("dismissal is per incident id", () => {
		expect(banner(crash(), { dismissed: new Set(["inc1"]) })).toBeNull();
		expect(
			banner(crash({ id: "inc2" }), { dismissed: new Set(["inc1"]) })
		).not.toBeNull();
	});

	test("a dismissed crash re-shows when it escalates to a crash loop", () => {
		const loop = crash({ state: "crash_loop" });
		const shown = banner(loop, { dismissed: new Set(["inc1"]) });
		expect(shown).not.toBeNull();
		expect(shown?.loop).toBe(true);
		expect(shown?.dismissKey).toBe("inc1:loop");
		expect(shown?.incidentId).toBe("inc1");
		expect(banner(loop, { dismissed: new Set(["inc1:loop"]) })).toBeNull();
		// Plain crashes keep the bare id, so stored dismissals keep working.
		expect(banner(crash(), { dismissed: new Set(["inc1"]) })).toBeNull();
		expect(crashDismissKey({ id: "inc1", state: "crashed" })).toBe("inc1");
	});

	test("a lastAt ahead of the client clock never reads as the future", () => {
		const ahead = crash({ lastAt: new Date(NOW + 5000).toISOString() });
		const title = banner(ahead)?.title ?? "";
		expect(title).toStartWith("Crashed now");
		expect(title).not.toContain(" in ");
	});

	test("screen-reader title has no ticking relative time", () => {
		const first = banner(crash());
		const later = banner(crash(), { now: NOW + 5 * 60_000 });
		expect(first?.srTitle).toBe("Crashed: Out of memory");
		expect(later?.srTitle).toBe(first?.srTitle);
		expect(later?.title).not.toBe(first?.title);
		expect(banner(crash({ titles: [] }))?.srTitle).toBe("Crashed");
	});

	test("dismissed ids parse defensively and stay capped", () => {
		expect(parseDismissed(null)).toEqual([]);
		expect(parseDismissed("not json")).toEqual([]);
		expect(parseDismissed('["a", 3, "b"]')).toEqual(["a", "b"]);
		let ids: string[] = [];
		for (let i = 0; i < MAX_CRASH_INCIDENTS_PER_SERVER + 5; i += 1) {
			ids = addDismissed(ids, `id${i}`);
		}
		expect(ids).toHaveLength(MAX_CRASH_INCIDENTS_PER_SERVER);
		expect(ids.at(-1)).toBe(`id${MAX_CRASH_INCIDENTS_PER_SERVER + 4}`);
		expect(addDismissed(["a", "b"], "a")).toEqual(["b", "a"]);
	});

	test("action mapping", () => {
		expect(crashActionTarget("version", BASE, "minecraft-java").href).toBe(
			`${BASE}/settings#version`
		);
		expect(crashActionTarget("mods", BASE, "minecraft-java").href).toBe(
			`${BASE}/mods`
		);
		expect(crashActionTarget("ports", BASE, "cs2").href).toBe(
			`${BASE}/settings#ports`
		);
		expect(crashActionTarget("files", BASE, "minecraft-java").href).toBe(
			`${BASE}/worlds`
		);
		expect(crashActionTarget("files", BASE, "tf2").href).toBe(`${BASE}/files`);
		expect(crashActionTarget("settings", BASE, "cs2")).toEqual({
			href: `${BASE}/settings`,
			label: "Open Settings",
			permission: "settings",
		});
	});

	test("explain link carries the shared prompt; hidden only when AI is off", () => {
		const href = explainCrashHref(BASE, "inc9");
		const url = new URL(href, "https://app.test");
		expect(url.pathname).toBe(`${BASE}/assistant`);
		expect(url.searchParams.get("prompt")).toBe(explainCrashPrompt("inc9"));
		expect(assistantAvailable(undefined)).toBe(true);
		expect(assistantAvailable({})).toBe(true);
		expect(assistantAvailable({ assistant: true })).toBe(true);
		expect(assistantAvailable({ assistant: false })).toBe(false);
	});

	test("occurrence label", () => {
		expect(crashOccurrencesLabel("crashed", 1)).toBe("Crash");
		expect(crashOccurrencesLabel("crash_loop", 3)).toBe(
			"Crash loop · 3 crashes"
		);
	});
});
