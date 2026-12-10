import { describe, expect, test } from "bun:test";

import type { FetchLike } from "../packages/infra/src/hetzner-api";
import type { HetznerServerTypesResponse } from "../packages/shared/src/availability";
import {
	formatPreflight,
	preflightExitCode,
	preflightReport,
	runPreflight,
} from "./hetzner-preflight";

const NOW = new Date("2026-10-24T12:00:00Z");
const EU = ["fsn1", "nbg1", "hel1"] as const;

const type = (
	name: string,
	memory: number,
	stock: Partial<Record<string, boolean>>
) => ({
	deprecation: null,
	locations: EU.map((location) => ({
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
		type("cpx22", 4, overrides.cpx22 ?? {}),
		type("cpx32", 8, overrides.cpx32 ?? {}),
		type("cpx42", 16, overrides.cpx42 ?? {}),
		type("cpx62", 32, overrides.cpx62 ?? {}),
		type("cpx12", 2, overrides.cpx12 ?? {}),
		type("cx23", 4, overrides.cx23 ?? {}),
		type("cx43", 16, overrides.cx43 ?? {}),
		type("cx53", 32, overrides.cx53 ?? {}),
	],
});

describe("hetzner-preflight", () => {
	test("everything in stock passes", () => {
		const report = preflightReport(fixture(), NOW);
		expect(report.soldOut).toEqual([]);
		expect(report.plansWithoutStock).toEqual([]);
		expect(report.memoryDrift).toEqual([]);
		// Pricing v3: Helsinki is the one launch location.
		expect(report.available.spark).toEqual(["hel1"]);
		expect(report.wakers).toEqual([
			{
				candidates: ["cx23", "cpx12", "cpx22"],
				inStock: "cx23",
				location: "nbg1",
				zone: "eu-central",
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
		expect(noColossus.plansWithoutStock).toEqual(["colossus"]);
		expect(preflightExitCode(noColossus, false)).toBe(1);
		expect(formatPreflight(noColossus)).toContain(
			"FAIL: no stock in any launch location for: colossus"
		);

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

		await expect(runPreflight({ argv: [], env: {} })).rejects.toThrow(
			"HCLOUD_TOKEN is required"
		);
		await expect(
			runPreflight({ argv: ["--nope"], env: { HCLOUD_TOKEN: "x" } })
		).rejects.toThrow('Unknown argument "--nope"');
	});
});
