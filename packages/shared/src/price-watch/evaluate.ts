import { z } from "zod";

import {
	EUR_TO_USD_BUFFERED,
	MIN_SELLABLE_MARGIN,
	type ZoneEconomics,
} from "../economics";
import { planServerTypeIn } from "../hetzner-offers";
import { LocationIdSchema, PLANS, type PlanId, priceZoneOf } from "../plans";
import type { PriceBook } from "../price-book";
import { costRate, type FxRate, fxAboveBuffer } from "./fx";
import {
	ADDON_HETZNER_COSTS,
	addonUnit,
	type PriceItem,
	priceItems,
	pricingZoneEconomics,
	snapshotZoneEconomicsFor,
} from "./items";
import {
	diffPriceSets,
	type LineChange,
	type PriceSet,
	type PriceSetProblem,
	priceSetFromPricing,
	priceSetProblems,
	pricingFromPriceSet,
} from "./lines";
import {
	MARGIN_EPSILON,
	RESUME_MARGIN_BAND,
	type Reprice,
	repriceBook,
} from "./reprice";

/**
 * One price watch run, as a pure function: the fetched Hetzner prices and
 * ECB rate, the live price book and the previous run's state in; the
 * items with their margins, the pause list, line changes, sanity problems
 * and (when trusted data says so) the next price book out.
 *
 * - A failed fetch (network, HTTP, rate budget) changes nothing: the last
 *   accepted prices stay in use and the data counts as stale after
 *   {@link STALE_AFTER_MS}. Without any accepted prices yet, the committed
 *   snapshot is used.
 * - A fetched set that looks wrong (unreadable, currency changed, a line
 *   missing or moving more than 50%) is recorded but not used: no reprice,
 *   and the items it touches are paused until a trusted set arrives.
 * - An item below {@link MIN_SELLABLE_MARGIN} pauses its unit (a plan in a
 *   zone, or an add-on); a paused unit resumes only at the floor plus
 *   {@link RESUME_MARGIN_BAND}. Retired plans never pause.
 */

/** Data older than this is alerted as stale. */
export const STALE_AFTER_MS = 24 * 60 * 60_000;

export type FetchOutcome<T> =
	| { ok: true; value: T }
	| { error: string; ok: false };

/**
 * What one run hands to the next (stored with the snapshot; dates are
 * coerced, so a state read back from MongoDB or JSON parses).
 */
export const WatchStateSchema = z.object({
	/** The last trusted Hetzner price set. */
	accepted: z
		.object({ currency: z.string(), lines: z.record(z.string(), z.number()) })
		.nullable(),
	/** When `accepted` was fetched (the last good data). */
	acceptedAt: z.coerce.date().nullable(),
	/**
	 * Units paused by the sanity guard; they stay paused until a trusted set
	 * arrives (a failed fetch or a re-cost does not clear them).
	 */
	guarded: z.array(z.string()).optional(),
	/** The last good ECB rate. */
	liveFx: z.object({ date: z.string(), rate: z.number() }).nullable(),
	/** Paused units (`plan:spark:eu`, `addon:static-ip`). */
	paused: z.array(z.string()),
	/** The first run (stale counting before any good data). */
	since: z.coerce.date(),
	/** The stale alert was sent for the current stale period. */
	stale: z.boolean(),
});
export type WatchState = z.infer<typeof WatchStateSchema>;

export type PriceWatchStatus =
	| "ok"
	| "paused"
	| "suspect"
	| "stale"
	| "fetch_failed";

export interface Evaluation {
	/** Line changes of a trusted set against the previous accepted one. */
	changes: LineChange[];
	fetchError: string | null;
	/** This run's Hetzner set (also when it was not trusted). */
	fetched: PriceSet | null;
	fx: {
		aboveBuffer: boolean;
		/** The rate went above the buffer in this run (alert once). */
		crossedBuffer: boolean;
		date: string | null;
		error: string | null;
		live: number | null;
		used: number;
	};
	/** Units paused by the sanity guard in this run. */
	guardUnits: string[];
	items: PriceItem[];
	newlyPaused: string[];
	paused: string[];
	problems: PriceSetProblem[];
	reprice: Reprice | null;
	resumed: string[];
	/** The data became stale in this run (alert once). */
	staleAlert: boolean;
	staleSince: Date;
	state: WatchState;
	status: PriceWatchStatus;
}

const asOf = (date: Date) => date.toISOString().slice(0, 10);

/** Read a fetched body; a body that does not parse is a sanity problem. */
function readFetched(hetzner: FetchOutcome<unknown> | null): {
	fetchError: string | null;
	fetched: PriceSet | null;
	problems: PriceSetProblem[];
} {
	if (hetzner === null) {
		return { fetchError: null, fetched: null, problems: [] };
	}
	if (!hetzner.ok) {
		return { fetchError: hetzner.error, fetched: null, problems: [] };
	}
	try {
		return {
			fetchError: null,
			fetched: priceSetFromPricing(hetzner.value),
			problems: [],
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			fetchError: null,
			fetched: null,
			problems: [{ kind: "parse_failed", message }],
		};
	}
}

/** The zones costed on a price set, or null when the set lacks a price we sell. */
type ZonesRead =
	| { error?: undefined; zones: ZoneEconomics[] }
	| { error: string; zones?: undefined };

function zonesFor(
	set: PriceSet,
	book: PriceBook,
	rate: number,
	now: Date
): ZonesRead {
	try {
		return {
			zones: pricingZoneEconomics(pricingFromPriceSet(set), {
				asOf: asOf(now),
				book,
				eurToUsd: rate,
			}),
		};
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

/** The sellable units a sanity problem touches. */
function unitsTouched(
	problem: PriceSetProblem,
	items: readonly PriceItem[]
): string[] {
	const sellable = items.filter((item) => item.sellable);
	if (problem.kind === "parse_failed" || problem.kind === "currency_changed") {
		return sellable.map((item) => item.unit);
	}
	const [kind, name, rawLocation] = problem.line.split(":");
	const location = LocationIdSchema.safeParse(rawLocation);
	const zone = location.success ? priceZoneOf(location.data).id : null;
	if (kind === "floating_ip") {
		return Object.keys(ADDON_HETZNER_COSTS).map(addonUnit);
	}
	const plans = sellable.filter((item) => item.kind === "plan");
	if (kind === "volume") {
		return plans.map((item) => item.unit);
	}
	return plans
		.filter(
			(item) =>
				item.zone === zone &&
				(kind === "primary_ip" ||
					(location.success &&
						planServerTypeIn(PLANS[item.id as PlanId], location.data) === name))
		)
		.map((item) => item.unit);
}

function minMarginByUnit(items: readonly PriceItem[]): Map<string, number> {
	const margins = new Map<string, number>();
	for (const item of items) {
		if (item.sellable) {
			margins.set(
				item.unit,
				Math.min(
					margins.get(item.unit) ?? Number.POSITIVE_INFINITY,
					item.margin
				)
			);
		}
	}
	return margins;
}

/** The pause list after this run (with the resume band). */
export function pausedUnits(
	items: readonly PriceItem[],
	previous: readonly string[],
	guard: ReadonlySet<string>
): string[] {
	const paused: string[] = [];
	for (const [unit, margin] of minMarginByUnit(items)) {
		const wasPaused = previous.includes(unit);
		const floor = wasPaused
			? MIN_SELLABLE_MARGIN + RESUME_MARGIN_BAND
			: MIN_SELLABLE_MARGIN;
		if (guard.has(unit) || margin < floor - MARGIN_EPSILON) {
			paused.push(unit);
		}
	}
	return paused.sort();
}

function statusOf(evaluation: {
	fetchError: string | null;
	paused: string[];
	problems: PriceSetProblem[];
	stale: boolean;
}): PriceWatchStatus {
	if (evaluation.problems.length > 0) {
		return "suspect";
	}
	if (evaluation.paused.length > 0) {
		return "paused";
	}
	if (evaluation.stale) {
		return "stale";
	}
	return evaluation.fetchError ? "fetch_failed" : "ok";
}

/**
 * The reprice of a trusted run: from the live book, or from `pending` (a
 * version published earlier and not live in Polar yet) so a rise already
 * on its way is not published twice.
 */
function repriceFrom(input: {
	accepted: PriceSet | null;
	book: PriceBook;
	items: PriceItem[];
	now: Date;
	pending?: PriceBook | null;
	rate: number;
	seeds?: ReadonlyMap<string, number>;
}): Reprice | null {
	const { pending } = input;
	if (!pending) {
		return repriceBook(input);
	}
	const zones = input.accepted
		? zonesFor(input.accepted, pending, input.rate, input.now).zones
		: undefined;
	return zones
		? repriceBook({
				book: pending,
				items: priceItems(zones, pending),
				now: input.now,
				seeds: input.seeds,
			})
		: null;
}

/** The cost data a run uses: the fetched set when it passes the guard. */
function acceptFetched(input: {
	accepted: PriceSet | null;
	book: PriceBook;
	fetched: PriceSet | null;
	now: Date;
	problems: PriceSetProblem[];
	rate: number;
	trustFetched: boolean;
}): {
	accepted: PriceSet | null;
	problems: PriceSetProblem[];
	trusted: boolean;
	zones: ZoneEconomics[] | undefined;
} {
	const { book, fetched, now, rate } = input;
	const problems = [...input.problems];
	const kept = {
		accepted: input.accepted,
		problems,
		trusted: false,
		zones: input.accepted
			? zonesFor(input.accepted, book, rate, now).zones
			: undefined,
	};
	if (!fetched) {
		return kept;
	}
	if (!input.trustFetched) {
		problems.push(...priceSetProblems(input.accepted, fetched));
	}
	if (problems.length > 0) {
		return kept;
	}
	const fresh = zonesFor(fetched, book, rate, now);
	if (fresh.error !== undefined) {
		problems.push({ kind: "parse_failed", message: fresh.error });
		return kept;
	}
	return { accepted: fetched, problems, trusted: true, zones: fresh.zones };
}

/** The FX part of a run's report. */
function fxReport(input: {
	ecb: FetchOutcome<FxRate> | null;
	liveFx: FxRate | null;
	previous: WatchState | null;
	rate: number;
}): Evaluation["fx"] {
	const { ecb, liveFx } = input;
	const aboveBuffer = fxAboveBuffer(liveFx?.rate ?? null);
	return {
		aboveBuffer,
		crossedBuffer:
			aboveBuffer && !fxAboveBuffer(input.previous?.liveFx?.rate ?? null),
		date: liveFx?.date ?? null,
		error: ecb && !ecb.ok ? ecb.error : null,
		live: liveFx?.rate ?? null,
		used: input.rate,
	};
}

/**
 * One price watch run (see the module comment).
 *
 * - `hetzner: null` and `ecb: null` re-cost the last accepted data without
 *   a fetch (a new price book went live): no line changes, no reprice.
 * - `trustFetched` (an operator accepted the fetched set after checking it
 *   by hand) skips the line and currency checks once; an unreadable body is
 *   still refused.
 * - `pending`: a published version not live yet; a further rise builds on it.
 */
export function evaluatePriceWatch(input: {
	book: PriceBook;
	ecb: FetchOutcome<FxRate> | null;
	hetzner: FetchOutcome<unknown> | null;
	now: Date;
	pending?: PriceBook | null;
	previous: WatchState | null;
	seeds?: ReadonlyMap<string, number>;
	trustFetched?: boolean;
}): Evaluation {
	const { book, ecb, now, previous } = input;
	const liveFx = ecb?.ok ? ecb.value : (previous?.liveFx ?? null);
	const rate = costRate(liveFx?.rate ?? null);
	const read = readFetched(input.hetzner);
	const { accepted, problems, trusted, zones } = acceptFetched({
		accepted: previous?.accepted ?? null,
		book,
		fetched: read.fetched,
		now,
		problems: read.problems,
		rate,
		trustFetched: input.trustFetched === true,
	});
	const items = priceItems(
		zones ?? snapshotZoneEconomicsFor(book, rate / EUR_TO_USD_BUFFERED),
		book
	);
	const touched = problems.flatMap((problem) => unitsTouched(problem, items));
	// Guard pauses hold until a trusted set arrives.
	const guardUnits = [
		...new Set(trusted ? touched : [...(previous?.guarded ?? []), ...touched]),
	].sort();
	const before = previous?.paused ?? [];
	const paused = pausedUnits(items, before, new Set(guardUnits));
	const since = previous?.since ?? now;
	const acceptedAt = trusted ? now : (previous?.acceptedAt ?? null);
	const staleSince = acceptedAt ?? since;
	const stale = now.getTime() - staleSince.getTime() > STALE_AFTER_MS;
	const changes =
		trusted && accepted
			? diffPriceSets(previous?.accepted ?? null, accepted)
			: [];
	return {
		changes,
		fetchError: read.fetchError,
		fetched: read.fetched,
		fx: fxReport({ ecb, liveFx, previous, rate }),
		guardUnits,
		items,
		newlyPaused: paused.filter((unit) => !before.includes(unit)),
		paused,
		problems,
		reprice: trusted ? repriceFrom({ ...input, accepted, items, rate }) : null,
		resumed: before.filter((unit) => !paused.includes(unit)),
		staleAlert: stale && !previous?.stale,
		staleSince,
		state: {
			accepted,
			acceptedAt,
			guarded: guardUnits,
			liveFx,
			paused,
			since,
			stale,
		},
		status: statusOf({
			fetchError: read.fetchError,
			paused,
			problems,
			stale,
		}),
	};
}
