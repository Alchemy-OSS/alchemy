import { describe, expect, test } from "bun:test";

import type { FetchLike } from "../packages/infra/src/hetzner-api";
import type { HetznerServerTypesResponse } from "../packages/shared/src/availability";
import {
	formatPreflight,
	preflightExitCode,
	preflightLocations,
	preflightReport,
	runPreflight,
} from "./hetzner-preflight";

const NOW = new Date("2026-10-24T12:00:00Z");
const EU = ["fsn1", "nbg1", "hel1"] as const;
const CPX = [...EU, "sin"] as const;
const US = ["ash", "hil"] as const;

const type = (
	name: string,
	memory: number,
	stock: Partial<Record<string, boolean>>,
	where: readonly string[] = CPX
) => ({
	deprecation: null,
	locations: where.map((location) => ({
		available: stock[location] ?? true,
		deprecation: null,
		name: location,
	})),
	memory,
	name,
});

/**
 * Every type in stock where Hetzner sells it (the current CPX generation in
 * Europe and Singapore, the first one in the US, CX in Europe), except
 * where a test says otherwise.
 */
const fixture = (
	overrides: Partial<Record<string, Partial<Record<string, boolean>>>> = {}
): HetznerServerTypesResponse => ({
	server_types: [
		type("cpx22", 4, overrides.cpx22 ?? {}),
		type("cpx32", 8, overrides.cpx32 ?? {}),
		type("cpx42", 16, overrides.cpx42 ?? {}),
		type("cpx62", 32, overrides.cpx62 ?? {}),
		type("cpx12", 2, overrides.cpx12 ?? {}),
		type("cx23", 4, overrides.cx23 ?? {}, EU),
		type("cx43", 16, overrides.cx43 ?? {}, EU),
		type("cx53", 32, overrides.cx53 ?? {}, EU),
		type("cpx11", 2, overrides.cpx11 ?? {}, US),
		type("cpx21", 4, overrides.cpx21 ?? {}, US),
		type("cpx31", 8, overrides.cpx31 ?? {}, US),
		type("cpx41", 16, overrides.cpx41 ?? {}, US),
		type("cpx51", 32, overrides.cpx51 ?? {}, US),
	],
});

/** Every zone opened (`OPEN_PRICE_ZONES=us,sin`). */
const ALL_OPEN = { locations: preflightLocations("us,sin") };

const EU_WAKER = {
	candidates: ["cx23", "cpx12", "cpx22"],
	inStock: "cx23",
	location: "nbg1",
	zone: "eu-central",
};

describe("hetzner-preflight", () => {
	test("only Europe is checked unless OPEN_PRICE_ZONES opens more", () => {
		expect(preflightLocations(undefined)).toEqual(["fsn1", "nbg1", "hel1"]);
		expect(preflightLocations("")).toEqual(["fsn1", "nbg1", "hel1"]);
		expect(preflightLocations("sin")).toEqual(["fsn1", "nbg1", "hel1", "sin"]);
		expect(ALL_OPEN.locations).toEqual([
			"fsn1",
			"nbg1",
			"hel1",
			"ash",
			"hil",
			"sin",
		]);
		expect(() => preflightLocations("mars")).toThrow("unknown price zone");
	});

	test("everything in stock passes (Europe only)", () => {
		const report = preflightReport(fixture(), NOW);
		expect(report.soldOut).toEqual([]);
		expect(report.plansWithoutStock).toEqual([]);
		expect(report.memoryDrift).toEqual([]);
<<<<<<< origin/port/regions-1210
		expect(report.available.spark).toEqual(["fsn1", "nbg1", "hel1"]);
		expect(report.wakers).toEqual([EU_WAKER]);
		expect(preflightExitCode(report, true)).toBe(0);
	});

	test("every opened zone is checked, with a waker per network zone", () => {
		const report = preflightReport(fixture(), NOW, ALL_OPEN);
		expect(report.soldOut).toEqual([]);
		expect(report.plansWithoutStock).toEqual([]);
		expect(report.available.spark).toEqual([
			"fsn1",
			"nbg1",
			"hel1",
			"ash",
			"hil",
			"sin",
		]);
||||||| a627ddc0
		expect(report.available.spark).toEqual(["fsn1", "nbg1", "hel1"]);
=======
		// Pricing v3: Helsinki is the one launch location.
		expect(report.available.spark).toEqual(["hel1"]);
>>>>>>> origin/merge/alchemy-1210
		expect(report.wakers).toEqual([
			EU_WAKER,
			{
				candidates: ["cpx11", "cpx21"],
				inStock: "cpx11",
				location: "ash",
				zone: "us-east",
			},
			{
				candidates: ["cpx11", "cpx21"],
				inStock: "cpx11",
				location: "hil",
				zone: "us-west",
			},
			{
				candidates: ["cpx12", "cpx11", "cpx22"],
				inStock: "cpx12",
				location: "sin",
				zone: "ap-southeast",
			},
		]);
		expect(preflightExitCode(report, true)).toBe(0);
	});

	test("a sold-out pair is reported with its wake fallback and fails", () => {
		// Germany's stock does not count: Helsinki is the one launch location.
		const report = preflightReport(
			fixture({ cpx42: { hel1: false }, cx43: { hel1: true } }),
			NOW
		);
		expect(report.soldOut).toEqual([
			{
				fallbackInStock: ["cx43"],
				location: "hel1",
				planId: "blaze",
				serverType: "cpx42",
			},
		]);
		expect(report.available.blaze).toEqual([]);
		expect(report.plansWithoutStock).toEqual(["blaze"]);
		expect(preflightExitCode(report, false)).toBe(1);
		expect(preflightExitCode(report, true)).toBe(1);
		expect(formatPreflight(report)).toContain(
			"blaze     hel1  cpx42  wake fallback in stock: cx43"
		);
	});

<<<<<<< origin/port/regions-1210
	test("a sellable plan with no stock in any open location, or no waker type, fails", () => {
		const noEuColossus = fixture({
			cpx62: { fsn1: false, hel1: false, nbg1: false, sin: false },
		});
		const noColossus = preflightReport(noEuColossus, NOW);
||||||| a627ddc0
	test("a sellable plan with no EU stock at all, or no waker type, fails", () => {
		const noColossus = preflightReport(
			fixture({ cpx62: { fsn1: false, hel1: false, nbg1: false } }),
			NOW
		);
=======
	test("a pair sold out outside the launch location is ignored", () => {
		const report = preflightReport(fixture({ cpx42: { nbg1: false } }), NOW);
		expect(report.soldOut).toEqual([]);
		expect(preflightExitCode(report, true)).toBe(0);
	});

	test("a sellable plan with no EU stock at all, or no waker type, fails", () => {
		const noColossus = preflightReport(
			fixture({ cpx62: { fsn1: false, hel1: false, nbg1: false } }),
			NOW
		);
>>>>>>> origin/merge/alchemy-1210
		expect(noColossus.plansWithoutStock).toEqual(["colossus"]);
		expect(preflightExitCode(noColossus, false)).toBe(1);
		expect(formatPreflight(noColossus)).toContain(
			"FAIL: no stock in any open location for: colossus"
		);
		// With the US open, its cpx51 still sells Colossus.
		const usOpen = preflightReport(noEuColossus, NOW, ALL_OPEN);
		expect(usOpen.plansWithoutStock).toEqual([]);
		expect(usOpen.available.colossus).toEqual(["ash", "hil"]);

		const noWaker = preflightReport(
			fixture({
				cpx12: { nbg1: false },
				cpx22: { nbg1: false },
				cx23: { nbg1: false },
			}),
			NOW
		);
		expect(noWaker.wakers[0]?.inStock).toBeNull();
		expect(preflightExitCode(noWaker, false)).toBe(1);
	});

	test("the US is checked on its own server types (cpx21 ...), with their fallbacks", () => {
		const report = preflightReport(
			fixture({ cpx21: { ash: false }, cpx22: { ash: true } }),
			NOW,
			ALL_OPEN
		);
		expect(report.soldOut).toEqual([
			{
				fallbackInStock: [],
				location: "ash",
				planId: "spark",
				serverType: "cpx21",
			},
		]);
		expect(report.available.spark).not.toContain("ash");
		expect(report.available.spark).toContain("hil");
	});

	test("a past unavailable_after counts as sold out", () => {
		const response = fixture();
		// Spark's types: cpx22 (Europe, Singapore) and cpx21 (the US).
		for (const spark of response.server_types.filter((entry) =>
			["cpx22", "cpx21"].includes(entry.name)
		)) {
			spark.deprecation = {
				announced: "2026-01-01T00:00:00Z",
				unavailable_after: "2026-10-01T00:00:00Z",
			};
		}
		const report = preflightReport(response, NOW, ALL_OPEN);
		expect(report.plansWithoutStock).toContain("spark");
	});

	test("memory drift against the infra table fails", () => {
		const response = fixture();
		const cpx32 = response.server_types[1] as { memory?: number };
		cpx32.memory = 6;
		const report = preflightReport(response, NOW);
		expect(report.memoryDrift).toEqual([
			{ hetznerMb: 6144, tableMb: 8192, type: "cpx32" },
		]);
		expect(preflightExitCode(report, false)).toBe(1);
	});

	test("runPreflight reads every page with the token and refuses without one", async () => {
		const seen: string[] = [];
		const all = fixture().server_types;
		const pages = [
			{
				meta: { pagination: { next_page: 2 } },
				server_types: all.slice(0, 3),
			},
			{ meta: { pagination: { next_page: null } }, server_types: all.slice(3) },
		];
		let page = 0;
		const fetchPages: FetchLike = (input, init) => {
			seen.push(`${input} ${init?.headers?.Authorization ?? ""}`);
			const body = pages[page];
			page += 1;
			return Promise.resolve(Response.json(body));
		};
		const result = await runPreflight({
			argv: ["--json"],
			env: { HCLOUD_TOKEN: "read-only" },
			fetch: fetchPages,
			now: NOW,
		});
		expect(result.exitCode).toBe(0);
		expect(seen).toHaveLength(2);
		expect(seen[0]).toContain("/v1/server_types");
		expect(seen[0]).toContain("Bearer read-only");
		expect(JSON.parse(result.output).ok).toBe(true);
		expect(result.report.available.spark).toEqual(["fsn1", "nbg1", "hel1"]);

		page = 0;
		const opened = await runPreflight({
			argv: [],
			env: { HCLOUD_TOKEN: "read-only", OPEN_PRICE_ZONES: "us" },
			fetch: fetchPages,
			now: NOW,
		});
		expect(opened.report.available.spark).toEqual([
			"fsn1",
			"nbg1",
			"hel1",
			"ash",
			"hil",
		]);

		await expect(runPreflight({ argv: [], env: {} })).rejects.toThrow(
			"HCLOUD_TOKEN is required"
		);
		await expect(
			runPreflight({ argv: ["--nope"], env: { HCLOUD_TOKEN: "x" } })
		).rejects.toThrow('Unknown argument "--nope"');
	});
});
