import { describe, expect, test } from "bun:test";

import type { FetchLike } from "../packages/infra/src/hetzner-api";
import type { HetznerServerTypesResponse } from "../packages/shared/src/availability";
import type { LocationId } from "../packages/shared/src/plans";
import {
	formatPreflight,
	preflightExitCode,
	preflightReport,
	runPreflight,
} from "./hetzner-preflight";

const NOW = new Date("2026-10-24T12:00:00Z");
/** Where Hetzner sells each generation: the current CPX and CX outside the US, the first CPX generation in the US. */
const CURRENT = ["fsn1", "nbg1", "hel1", "sin"] as const;
const US = ["ash", "hil"] as const;

const type = (
	name: string,
	memory: number,
	locations: readonly string[],
	stock: Partial<Record<string, boolean>>
) => ({
	deprecation: null,
	locations: locations.map((location) => ({
		available: stock[location] ?? true,
		deprecation: null,
		name: location,
	})),
	memory,
	name,
});

/** Every sellable type in stock everywhere, except where a test says otherwise. */
const fixture = (
	overrides: Partial<Record<string, Partial<Record<string, boolean>>>> = {}
): HetznerServerTypesResponse => ({
	server_types: [
		type("cpx22", 4, CURRENT, overrides.cpx22 ?? {}),
		type("cpx32", 8, CURRENT, overrides.cpx32 ?? {}),
		type("cpx42", 16, CURRENT, overrides.cpx42 ?? {}),
		type("cpx62", 32, CURRENT, overrides.cpx62 ?? {}),
		type("cpx12", 2, CURRENT, overrides.cpx12 ?? {}),
		type("cx23", 4, ["fsn1", "nbg1", "hel1"], overrides.cx23 ?? {}),
		type("cx43", 16, ["fsn1", "nbg1", "hel1"], overrides.cx43 ?? {}),
		type("cx53", 32, ["fsn1", "nbg1", "hel1"], overrides.cx53 ?? {}),
		type("cpx11", 2, US, overrides.cpx11 ?? {}),
		type("cpx21", 4, US, overrides.cpx21 ?? {}),
		type("cpx31", 8, US, overrides.cpx31 ?? {}),
		type("cpx41", 16, US, overrides.cpx41 ?? {}),
		type("cpx51", 32, US, overrides.cpx51 ?? {}),
	],
});

const ALL: LocationId[] = ["fsn1", "nbg1", "hel1", "ash", "hil", "sin"];

describe("hetzner-preflight", () => {
	test("everything in stock passes", () => {
		const report = preflightReport(fixture(), NOW);
		expect(report.soldOut).toEqual([]);
		expect(report.plansWithoutStock).toEqual([]);
		expect(report.memoryDrift).toEqual([]);
		for (const planId of ["spark", "ember", "blaze", "colossus"]) {
			expect(report.available[planId]).toEqual(ALL);
		}
		expect(report.wakers).toEqual([
			{
				candidates: ["cx23", "cpx12", "cpx22"],
				inStock: "cx23",
				location: "nbg1",
				zone: "eu-central",
			},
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

	test("a sold-out pair is reported with its wake fallback; --strict fails on it", () => {
		const report = preflightReport(
			fixture({ cpx42: { nbg1: false }, cx43: { nbg1: true } }),
			NOW
		);
		expect(report.soldOut).toEqual([
			{
				fallbackInStock: ["cx43"],
				location: "nbg1",
				planId: "blaze",
				serverType: "cpx42",
			},
		]);
		expect(report.available.blaze).toEqual(ALL.filter((l) => l !== "nbg1"));
		expect(preflightExitCode(report, false)).toBe(0);
		expect(preflightExitCode(report, true)).toBe(1);
		expect(formatPreflight(report)).toContain(
			"blaze     nbg1  cpx42  wake fallback in stock: cx43"
		);
	});

	test("a US plan is checked on its first generation type", () => {
		const report = preflightReport(fixture({ cpx41: { hil: false } }), NOW);
		expect(report.soldOut).toEqual([
			{
				// Hillsboro has no other 16 GB shared type to wake an existing server on.
				fallbackInStock: [],
				location: "hil",
				planId: "blaze",
				serverType: "cpx41",
			},
		]);
		expect(report.available.blaze).toEqual(ALL.filter((l) => l !== "hil"));
		// The current generation in stock in Europe never stands in for the US type.
		expect(report.available.spark).toEqual(ALL);
	});

	test("a sellable plan with no stock anywhere, or a zone with no waker type, fails", () => {
		const noColossus = preflightReport(
			fixture({
				cpx51: { ash: false, hil: false },
				cpx62: { fsn1: false, hel1: false, nbg1: false, sin: false },
			}),
			NOW
		);
		expect(noColossus.plansWithoutStock).toEqual(["colossus"]);
		expect(preflightExitCode(noColossus, false)).toBe(1);
		expect(formatPreflight(noColossus)).toContain(
			"FAIL: no stock in any location for: colossus"
		);
		const onlyUs = preflightReport(
			fixture({ cpx62: { fsn1: false, hel1: false, nbg1: false, sin: false } }),
			NOW
		);
		expect(onlyUs.plansWithoutStock).toEqual([]);
		expect(onlyUs.available.colossus).toEqual(["ash", "hil"]);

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
		const noSingaporeWaker = preflightReport(
			fixture({ cpx12: { sin: false }, cpx22: { sin: false } }),
			NOW
		);
		expect(
			noSingaporeWaker.wakers.find((waker) => waker.zone === "ap-southeast")
				?.inStock
		).toBeNull();
		expect(preflightExitCode(noSingaporeWaker, false)).toBe(1);
	});

	test("a past unavailable_after counts as sold out", () => {
		const response = fixture();
		const [spark] = response.server_types;
		if (!spark) {
			throw new Error("fixture has no cpx22");
		}
		spark.deprecation = {
			announced: "2026-01-01T00:00:00Z",
			unavailable_after: "2026-10-01T00:00:00Z",
		};
		const report = preflightReport(response, NOW);
		// Only the US, on the first generation cpx21, still sells Spark.
		expect(report.available.spark).toEqual(["ash", "hil"]);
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

		await expect(runPreflight({ argv: [], env: {} })).rejects.toThrow(
			"HCLOUD_TOKEN is required"
		);
		await expect(
			runPreflight({ argv: ["--nope"], env: { HCLOUD_TOKEN: "x" } })
		).rejects.toThrow('Unknown argument "--nope"');
	});
});
