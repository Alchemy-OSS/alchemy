import { describe, expect, it } from "bun:test";

import { EU_LOCATIONS } from "../plans";
import { SEED_PRICE_BOOK } from "../price-book";
import {
	type Evaluation,
	evaluatePriceWatch,
	pausedUnits,
	STALE_AFTER_MS,
	WatchStateSchema,
} from "./evaluate";
import { pricingBody, scaleType } from "./fixtures";
import type { PriceItem } from "./items";

const T0 = new Date("2026-12-01T00:00:00.000Z");
const ECB = { ok: true as const, value: { date: "2026-11-30", rate: 1.09 } };
const FAILED = {
	error: "Hetzner GET /pricing answered 503",
	ok: false as const,
};

function run(
	body: unknown,
	options: {
		ecb?: Parameters<typeof evaluatePriceWatch>[0]["ecb"];
		hetzner?: Parameters<typeof evaluatePriceWatch>[0]["hetzner"];
		now?: Date;
		previous?: Evaluation | null;
	} = {}
): Evaluation {
	return evaluatePriceWatch({
		book: SEED_PRICE_BOOK,
		ecb: options.ecb ?? ECB,
		hetzner: options.hetzner ?? { ok: true, value: body },
		now: options.now ?? T0,
		previous: options.previous?.state ?? null,
	});
}

const later = (ms: number) => new Date(T0.getTime() + ms);
const HOUR = 60 * 60_000;

describe("evaluatePriceWatch", () => {
	it("accepts today's prices with nothing paused or repriced", () => {
		const result = run(pricingBody());
		expect(result.status).toBe("ok");
		expect(result.paused).toEqual([]);
		expect(result.reprice).toBeNull();
		expect(
			result.items.some(
				(item) => item.key === "plan:spark:eu:priceMonthlyCents"
			)
		).toBe(true);
		expect(
			result.items.some(
				(item) => item.key === "addon:static-ip:priceMonthlyCents"
			)
		).toBe(true);
		expect(result.state.acceptedAt).toEqual(T0);
	});

	it("pauses a plan whose cost rise breaks the floor and proposes a new price", () => {
		const base = run(pricingBody());
		const rise = run(
			pricingBody({ factor: scaleType("cpx22", EU_LOCATIONS, 1.3) }),
			{
				now: later(6 * HOUR),
				previous: base,
			}
		);
		expect(rise.newlyPaused).toEqual(["plan:spark:eu"]);
		expect(rise.status).toBe("paused");
		const change = rise.reprice?.changes.find(
			(entry) => entry.id === "spark" && entry.field === "priceMonthlyCents"
		);
		expect(change?.oldCents).toBe(2399);
		expect((change?.newCents ?? 0) % 100).toBe(99);
		expect(rise.reprice?.book.version).toBe(1);
		expect(
			rise.changes.some(
				(line) => line.line === "server_type:cpx22:nbg1:monthly"
			)
		).toBe(true);
	});

	it("records and alerts a cost decrease without lowering any price", () => {
		const base = run(pricingBody());
		const drop = run(
			pricingBody({ factor: scaleType("cpx32", ["nbg1"], 0.9) }),
			{
				previous: base,
			}
		);
		expect(drop.changes.map((line) => line.line)).toContain(
			"server_type:cpx32:nbg1:monthly"
		);
		expect(drop.reprice).toBeNull();
		expect(drop.paused).toEqual([]);
	});

	it("never pauses or reprices a retired plan", () => {
		const base = run(pricingBody());
		const rise = run(
			pricingBody({ factor: scaleType("ccx23", EU_LOCATIONS, 1.45) }),
			{ previous: base }
		);
		expect(rise.paused.some((unit) => unit.startsWith("plan:inferno"))).toBe(
			false
		);
		expect(
			rise.reprice?.changes.some((change) => change.id === "inferno") ?? false
		).toBe(false);
		expect(rise.changes.length).toBeGreaterThan(0);
	});

	it("alerts once when the live rate goes above the buffer and costs at that rate", () => {
		const high = {
			ok: true as const,
			value: { date: "2026-11-30", rate: 1.25 },
		};
		const first = run(pricingBody(), { ecb: high });
		expect(first.fx).toMatchObject({
			aboveBuffer: true,
			crossedBuffer: true,
			used: 1.25,
		});
		const second = run(pricingBody(), { ecb: high, previous: first });
		expect(second.fx.crossedBuffer).toBe(false);
		expect(first.reprice).not.toBeNull();
	});

	it("keeps the last rate when the ECB fetch fails", () => {
		const first = run(pricingBody());
		const second = run(pricingBody(), {
			ecb: { error: "ECB answered 500", ok: false },
			previous: first,
		});
		expect(second.fx).toMatchObject({ error: "ECB answered 500", live: 1.09 });
	});

	it("keeps the last snapshot on a failed fetch and alerts once after 24 hours", () => {
		const base = run(pricingBody());
		const soon = run(null, {
			hetzner: FAILED,
			now: later(23 * HOUR),
			previous: base,
		});
		expect(soon).toMatchObject({
			reprice: null,
			staleAlert: false,
			status: "fetch_failed",
		});
		expect(soon.state.accepted).toEqual(base.state.accepted);
		expect(soon.paused).toEqual([]);
		const stale = run(null, {
			hetzner: FAILED,
			now: later(STALE_AFTER_MS + HOUR),
			previous: soon,
		});
		expect(stale).toMatchObject({ staleAlert: true, status: "stale" });
		const again = run(null, {
			hetzner: FAILED,
			now: later(STALE_AFTER_MS + 7 * HOUR),
			previous: stale,
		});
		expect(again.staleAlert).toBe(false);
		const back = run(pricingBody(), {
			now: later(STALE_AFTER_MS + 13 * HOUR),
			previous: again,
		});
		expect(back.state.stale).toBe(false);
	});

	it("never pauses sales because of a failed fetch alone", () => {
		const result = run(null, { hetzner: FAILED });
		expect(result.paused).toEqual([]);
		expect(result.items.length).toBeGreaterThan(0);
	});

	it("rejects a line that moves more than 50% and pauses only what it touches", () => {
		const base = run(pricingBody());
		const jump = run(
			pricingBody({ factor: scaleType("cpx42", ["nbg1"], 1.6) }),
			{
				previous: base,
			}
		);
		expect(jump.problems).toEqual([
			expect.objectContaining({
				kind: "line_jump",
				line: "server_type:cpx42:nbg1:hourly",
			}),
			expect.objectContaining({
				kind: "line_jump",
				line: "server_type:cpx42:nbg1:monthly",
			}),
		]);
		expect(jump.guardUnits).toEqual(["plan:blaze:eu"]);
		expect(jump.paused).toEqual(["plan:blaze:eu"]);
		expect(jump.reprice).toBeNull();
		expect(jump.state.accepted).toEqual(base.state.accepted);
		expect(jump.status).toBe("suspect");
	});

	it("pauses everything on a currency change or an unreadable body", () => {
		const base = run(pricingBody());
		const usd = run(pricingBody({ currency: "USD" }), { previous: base });
		expect(usd.problems[0]?.kind).toBe("currency_changed");
		const broken = run({ pricing: { currency: "EUR" } }, { previous: base });
		expect(broken.problems[0]?.kind).toBe("parse_failed");
		for (const result of [usd, broken]) {
			expect(result.paused).toContain("plan:spark:eu");
			expect(result.paused).toContain("addon:static-ip");
			expect(result.reprice).toBeNull();
		}
	});

	it("pauses what a missing line touches", () => {
		const base = run(pricingBody());
		const missing = run(
			pricingBody({ drop: ["floating_ip:ipv4:fsn1:monthly"] }),
			{ previous: base }
		);
		expect(missing.problems).toEqual([
			{
				kind: "line_missing",
				line: "floating_ip:ipv4:fsn1:monthly",
				oldAmount: expect.any(Number),
			},
		]);
		expect(missing.paused).toEqual(["addon:static-ip"]);
	});
});

describe("evaluatePriceWatch across runs", () => {
	// Helsinki: the Europe prices are costed there (pricing v3).
	const jumpBody = () =>
		pricingBody({ factor: scaleType("cpx42", ["hel1"], 1.6) });

	it("keeps guard pauses through a failed fetch until a trusted set arrives", () => {
		const base = run(pricingBody());
		const jump = run(jumpBody(), { previous: base });
		const failed = run(null, {
			hetzner: FAILED,
			now: later(6 * HOUR),
			previous: jump,
		});
		expect(failed.paused).toEqual(["plan:blaze:eu"]);
		expect(failed.resumed).toEqual([]);
		const trusted = run(pricingBody(), {
			now: later(12 * HOUR),
			previous: failed,
		});
		expect(trusted.paused).toEqual([]);
		expect(trusted.resumed).toEqual(["plan:blaze:eu"]);
	});

	it("accepts a rejected set once an operator trusts it, and reprices from it", () => {
		const base = run(pricingBody());
		const jump = run(jumpBody(), { previous: base });
		const accepted = evaluatePriceWatch({
			book: SEED_PRICE_BOOK,
			ecb: ECB,
			hetzner: { ok: true, value: jumpBody() },
			now: later(HOUR),
			previous: jump.state,
			trustFetched: true,
		});
		expect(accepted.problems).toEqual([]);
		expect(accepted.state.acceptedAt).toEqual(later(HOUR));
		expect(
			accepted.reprice?.changes.some((change) => change.id === "blaze")
		).toBe(true);
	});

	it("still refuses an unreadable body an operator trusts", () => {
		const base = run(pricingBody());
		const broken = evaluatePriceWatch({
			book: SEED_PRICE_BOOK,
			ecb: ECB,
			hetzner: { ok: true, value: { pricing: {} } },
			now: later(HOUR),
			previous: base.state,
			trustFetched: true,
		});
		expect(broken.problems[0]?.kind).toBe("parse_failed");
		expect(broken.reprice).toBeNull();
	});

	it("re-costs the accepted set without a fetch: no changes, no reprice, stale clock unchanged", () => {
		const base = run(pricingBody());
		const rise = run(
			pricingBody({ factor: scaleType("cpx22", EU_LOCATIONS, 1.3) }),
			{ now: later(6 * HOUR), previous: base }
		);
		const newBook = rise.reprice?.book;
		expect(newBook).toBeDefined();
		const recost = evaluatePriceWatch({
			book: newBook ?? SEED_PRICE_BOOK,
			ecb: null,
			hetzner: null,
			now: later(7 * HOUR),
			previous: rise.state,
		});
		expect(recost.changes).toEqual([]);
		expect(recost.reprice).toBeNull();
		expect(recost.fetchError).toBeNull();
		expect(recost.state.acceptedAt).toEqual(later(6 * HOUR));
		expect(recost.resumed).toEqual(["plan:spark:eu"]);
		expect(recost.status).toBe("ok");
	});

	it("builds a further rise on a pending version instead of publishing the same rise twice", () => {
		const base = run(pricingBody());
		const riseBody = pricingBody({
			factor: scaleType("cpx22", EU_LOCATIONS, 1.3),
		});
		const rise = run(riseBody, { now: later(6 * HOUR), previous: base });
		const pending = rise.reprice?.book ?? null;
		const again = evaluatePriceWatch({
			book: SEED_PRICE_BOOK,
			ecb: ECB,
			hetzner: { ok: true, value: riseBody },
			now: later(12 * HOUR),
			pending,
			previous: rise.state,
		});
		expect(again.reprice).toBeNull();
		expect(again.paused).toEqual(["plan:spark:eu"]);
	});
});

describe("pausedUnits", () => {
	/** An hourly rate (10% gross floor, resumes at 12%). */
	const item = (unit: string, margin: number, sellable = true): PriceItem => ({
		costCents: 1,
		field: "priceHourlyCents",
		floor: 0.1,
		id: unit.split(":")[1] ?? "",
		key: `${unit}:priceHourlyCents`,
		kind: "plan",
		margin,
		metric: "gross",
		priceCents: 1,
		resumeAt: 0.12,
		sellable,
		unit,
		zone: "eu",
	});
	/** A monthly cap (2% after fees, resumes at 3%). */
	const cap = (unit: string, margin: number): PriceItem => ({
		...item(unit, margin),
		field: "priceMonthlyCents",
		floor: 0.02,
		key: `${unit}:priceMonthlyCents`,
		metric: "cap",
		resumeAt: 0.03,
	});

	it("pauses a monthly cap under 2% after fees, resumes it at 3%", () => {
		expect(pausedUnits([cap("plan:spark:eu", 0.04)], [], new Set())).toEqual(
			[]
		);
		expect(pausedUnits([cap("plan:spark:eu", 0.019)], [], new Set())).toEqual([
			"plan:spark:eu",
		]);
		expect(
			pausedUnits([cap("plan:spark:eu", 0.025)], ["plan:spark:eu"], new Set())
		).toEqual(["plan:spark:eu"]);
		expect(
			pausedUnits([cap("plan:spark:eu", 0.03)], ["plan:spark:eu"], new Set())
		).toEqual([]);
	});

	it("pauses below the 10% floor", () => {
		expect(pausedUnits([item("plan:spark:eu", 0.099)], [], new Set())).toEqual([
			"plan:spark:eu",
		]);
	});

	it("keeps a paused item paused until the margin is 2 points above the floor", () => {
		expect(
			pausedUnits([item("plan:spark:eu", 0.115)], ["plan:spark:eu"], new Set())
		).toEqual(["plan:spark:eu"]);
		expect(
			pausedUnits([item("plan:spark:eu", 0.12)], ["plan:spark:eu"], new Set())
		).toEqual([]);
	});

	it("does not pause an item that was never paused between the floor and the band", () => {
		expect(pausedUnits([item("plan:spark:eu", 0.105)], [], new Set())).toEqual(
			[]
		);
	});

	it("never pauses a retired plan, even below the floor", () => {
		expect(
			pausedUnits([item("plan:inferno:eu", -0.5, false)], [], new Set())
		).toEqual([]);
	});
});

describe("WatchStateSchema", () => {
	it("reads back a state stored as JSON (dates as strings) for the next run", () => {
		const base = run(pricingBody());
		const stored = JSON.parse(JSON.stringify(base.state)) as unknown;
		const state = WatchStateSchema.parse(stored);
		expect(state.acceptedAt).toEqual(T0);
		expect(state.since).toEqual(T0);
		const next = evaluatePriceWatch({
			book: SEED_PRICE_BOOK,
			ecb: ECB,
			hetzner: FAILED,
			now: later(HOUR),
			previous: state,
		});
		expect(next.state.accepted).toEqual(base.state.accepted);
		expect(next.status).toBe("fetch_failed");
	});
});
