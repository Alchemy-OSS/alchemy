import { describe, expect, test } from "bun:test";

import { API_ROUTES, XPROMO_ROUTES } from "./openapi";
import { seasonTentpoles, TENTPOLES } from "./tentpoles";
import {
	ALCHEMY_XPROMO_SURFACES,
	isRenownUrl,
	parseRenownTentpoles,
	resolveXpromo,
	XpromoClickInputSchema,
} from "./xpromo";

/** Outside every bundled tentpole (Smissmas 2026 starts on Dec 1). */
const QUIET_DAY = new Date("2026-11-20T12:00:00Z");
const SMISSMAS_DAY = new Date("2026-12-10T12:00:00Z");

describe("renown cross-promo contract", () => {
	test("Alchemy renders exactly its three surfaces", () => {
		expect([...ALCHEMY_XPROMO_SURFACES]).toEqual([
			"alchemy-tf2-wizard",
			"alchemy-tf2-panel",
			"alchemy-dashboard-banner",
		]);
	});

	test("what Renown's API serves (fixed tentpoles and season starts) parses unchanged", () => {
		const served = [
			...TENTPOLES,
			...seasonTentpoles([
				{
					endDate: null,
					id: "s12",
					label: "Season 12",
					number: 12,
					startDate: "2026-12-01",
				},
			]),
		];
		const body = JSON.parse(JSON.stringify({ tentpoles: served }));
		expect(parseRenownTentpoles(body)).toEqual(served);
	});

	test("only https renown.tf links are shown", () => {
		expect(isRenownUrl("https://renown.tf")).toBe(true);
		expect(isRenownUrl("https://renown.tf/play")).toBe(true);
		expect(isRenownUrl("https://play.renown.tf/x")).toBe(true);
		for (const url of [
			"http://renown.tf",
			"https://renown.tf.evil.example",
			"https://evilrenown.tf",
			"javascript:alert(1)",
			"not a url",
		]) {
			expect(isRenownUrl(url)).toBe(false);
		}
	});

	test("the routes are in the registry, session or operator only", () => {
		for (const route of XPROMO_ROUTES) {
			expect(API_ROUTES).toContain(route);
			expect(["session", "operator"]).toContain(route.auth);
		}
	});
});

describe("promo resolution", () => {
	test("the TF2 cards show the evergreen copy outside a tentpole", () => {
		for (const surface of [
			"alchemy-tf2-wizard",
			"alchemy-tf2-panel",
		] as const) {
			const promo = resolveXpromo(surface, TENTPOLES, QUIET_DAY);
			expect(promo).toMatchObject({
				campaign: "evergreen",
				cta: "See Renown",
				headline: "Play MvM with progression on Renown",
				loud: false,
				surface,
			});
			const url = new URL(promo?.url ?? "");
			expect(url.origin).toBe("https://renown.tf");
			expect(Object.fromEntries(url.searchParams)).toEqual({
				utm_campaign: "evergreen",
				utm_medium: surface,
				utm_source: "alchemy",
			});
		}
	});

	test("the dashboard banner is null outside a tentpole", () => {
		expect(
			resolveXpromo("alchemy-dashboard-banner", TENTPOLES, QUIET_DAY)
		).toBeNull();
	});

	test("a live tentpole takes every Alchemy surface, banner included", () => {
		const banner = resolveXpromo(
			"alchemy-dashboard-banner",
			TENTPOLES,
			SMISSMAS_DAY
		);
		expect(banner).toMatchObject({
			campaign: "smissmas-2026",
			headline: "Smissmas is on",
			loud: true,
		});
		expect(banner?.url).toBe(
			"https://renown.tf/play?utm_source=alchemy&utm_medium=alchemy-dashboard-banner&utm_campaign=smissmas-2026"
		);
		expect(
			resolveXpromo("alchemy-tf2-panel", TENTPOLES, SMISSMAS_DAY)?.campaign
		).toBe("smissmas-2026");
	});
});

describe("click validation", () => {
	test("accepts Alchemy surfaces with known campaigns", () => {
		for (const input of [
			{ campaign: "evergreen", surface: "alchemy-tf2-wizard" },
			{ campaign: "smissmas-2026", surface: "alchemy-dashboard-banner" },
			{ campaign: "season-3-start", surface: "alchemy-tf2-panel" },
		]) {
			expect(XpromoClickInputSchema.safeParse(input).success).toBe(true);
		}
	});

	test("refuses Renown surfaces, unknown surfaces and unknown campaigns", () => {
		for (const input of [
			{ campaign: "evergreen", surface: "renown-banner" },
			{ campaign: "evergreen", surface: "alchemy-sidebar" },
			{ campaign: "made-up", surface: "alchemy-tf2-wizard" },
			{ campaign: "season-x-start", surface: "alchemy-tf2-wizard" },
			{ campaign: "evergreen" },
			{ campaign: 1, surface: "alchemy-tf2-wizard" },
		]) {
			expect(XpromoClickInputSchema.safeParse(input).success).toBe(false);
		}
	});
});
