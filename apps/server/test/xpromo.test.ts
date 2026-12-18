import { describe, expect, test } from "bun:test";
import { TENTPOLES, type Tentpole } from "@alchemy/shared/tentpoles";
import {
	parseRenownTentpoles,
	XPROMO_FETCH_TIMEOUT_MS,
} from "@alchemy/shared/xpromo";

import { XpromoService } from "../src/services/xpromo";

/**
 * Renown cross-promo, the tentpole feed: Renown's list when it answers, the
 * bundled calendar otherwise, cached per instance. The click counters and
 * the routes are in `xpromo-mongo.test.ts`.
 */

const RENOWN_BASE = "https://api.renown.test";
const RENOWN_URL = `${RENOWN_BASE}/api/renown/tentpoles`;
const MINUTE = 60_000;

const SEASON_TENTPOLE: Tentpole = {
	alchemy: {
		body: "Season 12 has started on Renown.",
		cta: "Play the new season",
		headline: "Season 12 is live",
		surfaces: [
			"alchemy-dashboard-banner",
			"alchemy-tf2-wizard",
			"alchemy-tf2-panel",
		],
		url: "https://renown.tf/play",
	},
	approximate: false,
	end: "2026-11-26",
	id: "season-12-start",
	owner: "renown",
	renown: null,
	start: "2026-11-20",
};

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "content-type": "application/json" },
		status,
	});
}

interface FakeFetch {
	calls: string[];
	fetch: typeof fetch;
}

function fakeFetch(
	answer: (url: string, init?: RequestInit) => Promise<Response>
): FakeFetch {
	const calls: string[] = [];
	const impl = (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		calls.push(url);
		return answer(url, init);
	};
	return { calls, fetch: impl as unknown as typeof fetch };
}

const answers = (body: unknown) =>
	fakeFetch(() => Promise.resolve(jsonResponse(body)));

function service(
	fetcher: FakeFetch,
	options: {
		clock?: { now: number };
		enabled?: boolean;
		renownApiUrl?: string | null;
		timeoutSignal?: (ms: number) => AbortSignal;
	} = {}
) {
	const clock = options.clock ?? { now: 0 };
	return new XpromoService({
		enabled: options.enabled ?? true,
		fetch: fetcher.fetch,
		now: () => clock.now,
		// A trailing slash, as an operator may write it.
		renownApiUrl:
			options.renownApiUrl === undefined
				? `${RENOWN_BASE}/`
				: options.renownApiUrl,
		timeoutSignal: options.timeoutSignal,
	});
}

describe("tentpole feed with fallback", () => {
	test("uses Renown's list (with season starts) when it answers", async () => {
		const fetcher = answers({ tentpoles: [SEASON_TENTPOLE] });
		const list = await service(fetcher).tentpoles();
		expect(fetcher.calls).toEqual([RENOWN_URL]);
		expect(list.source).toBe("renown");
		expect(list.tentpoles.map((t) => t.id)).toEqual(["season-12-start"]);
	});

	test("without RENOWN_API_URL serves the bundled calendar and makes no request", async () => {
		const fetcher = answers({ tentpoles: [SEASON_TENTPOLE] });
		const xpromo = service(fetcher, { renownApiUrl: null });
		const list = await xpromo.tentpoles();
		expect(list.source).toBe("bundled");
		expect(list.tentpoles).toBe(TENTPOLES);
		expect(
			(await xpromo.promo("alchemy-tf2-wizard", new Date("2026-11-20"))).promo
				?.campaign
		).toBe("evergreen");
		expect(fetcher.calls).toEqual([]);
	});

	test("caches for 10 minutes and shares one request between callers", async () => {
		const fetcher = answers({ tentpoles: [SEASON_TENTPOLE] });
		const clock = { now: 0 };
		const xpromo = service(fetcher, { clock });
		await Promise.all([xpromo.tentpoles(), xpromo.tentpoles()]);
		expect(fetcher.calls).toHaveLength(1);
		clock.now = 10 * MINUTE - 1;
		await xpromo.tentpoles();
		expect(fetcher.calls).toHaveLength(1);
		clock.now = 10 * MINUTE;
		await xpromo.tentpoles();
		expect(fetcher.calls).toHaveLength(2);
	});

	const failures: [string, () => Promise<Response>][] = [
		["a network error", () => Promise.reject(new Error("ECONNREFUSED"))],
		[
			"a 404 (endpoint not live yet)",
			() => Promise.resolve(jsonResponse({}, 404)),
		],
		["a 500", () => Promise.resolve(jsonResponse({ error: "boom" }, 500))],
		[
			"a body that is not JSON",
			() => Promise.resolve(new Response("<html>", { status: 200 })),
		],
		[
			"a body of the wrong shape",
			() => Promise.resolve(jsonResponse({ tentpoles: [{ id: "x" }] })),
		],
		[
			"an Alchemy link that is not Renown",
			() =>
				Promise.resolve(
					jsonResponse({
						tentpoles: [
							{
								...SEASON_TENTPOLE,
								alchemy: {
									...SEASON_TENTPOLE.alchemy,
									url: "https://evil.example/play",
								},
							},
						],
					})
				),
		],
	];
	for (const [name, answer] of failures) {
		test(`falls back to the bundled list on ${name}`, async () => {
			const list = await service(fakeFetch(answer)).tentpoles();
			expect(list.source).toBe("bundled");
			expect(list.tentpoles).toBe(TENTPOLES);
		});
	}

	test("aborts a slow answer at the timeout and caches the fallback", async () => {
		const timeouts: number[] = [];
		const controller = new AbortController();
		// Never answers on its own: only the abort ends the request.
		const fetcher = fakeFetch(
			(_url, init) =>
				new Promise<Response>((_resolve, reject) => {
					const signal = init?.signal;
					if (signal?.aborted) {
						reject(signal.reason);
						return;
					}
					signal?.addEventListener("abort", () => reject(signal.reason));
				})
		);
		const clock = { now: 0 };
		const xpromo = service(fetcher, {
			clock,
			timeoutSignal: (ms) => {
				timeouts.push(ms);
				return controller.signal;
			},
		});
		const pending = xpromo.tentpoles();
		controller.abort(new DOMException("timed out", "TimeoutError"));
		const list = await pending;
		expect(timeouts).toEqual([XPROMO_FETCH_TIMEOUT_MS]);
		expect(list.source).toBe("bundled");
		clock.now = 5 * MINUTE;
		await xpromo.tentpoles();
		expect(fetcher.calls).toHaveLength(1);
	});

	test("drops surfaces this copy does not know instead of failing", () => {
		const parsed = parseRenownTentpoles({
			tentpoles: [
				{
					...SEASON_TENTPOLE,
					alchemy: {
						...SEASON_TENTPOLE.alchemy,
						surfaces: ["alchemy-tf2-panel", "alchemy-future-surface"],
					},
				},
			],
		});
		expect(parsed?.[0]?.alchemy?.surfaces).toEqual(["alchemy-tf2-panel"]);
	});

	test("season starts from Renown's feed take the banner while they run", async () => {
		const xpromo = service(answers({ tentpoles: [SEASON_TENTPOLE] }));
		const during = await xpromo.promo(
			"alchemy-dashboard-banner",
			new Date("2026-11-22T00:00:00Z")
		);
		expect(during.source).toBe("renown");
		expect(during.promo?.campaign).toBe("season-12-start");
		const after = await xpromo.promo(
			"alchemy-dashboard-banner",
			new Date("2026-11-27T00:00:00Z")
		);
		expect(after.promo).toBeNull();
	});
});

describe("XPROMO_ENABLED (#62)", () => {
	test("off: no promo on any surface and Renown is never called", async () => {
		const fetcher = answers({ tentpoles: [SEASON_TENTPOLE] });
		const xpromo = service(fetcher, { enabled: false });
		for (const surface of [
			"alchemy-dashboard-banner",
			"alchemy-tf2-wizard",
			"alchemy-tf2-panel",
		] as const) {
			expect(
				await xpromo.promo(surface, new Date("2026-11-22T00:00:00Z"))
			).toEqual({ promo: null, source: "bundled" });
		}
		expect(fetcher.calls).toEqual([]);
	});
});
