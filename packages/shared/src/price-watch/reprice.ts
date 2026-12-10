<<<<<<< origin/port/regions-1210
import { MIN_SELLABLE_MARGIN } from "../economics";
import { locationPriceRatio } from "../hetzner-offers";
import { planPricesIn } from "../location-prices";
import { getPlan, PRICE_ZONES, type PriceZoneId } from "../plans";
||||||| a627ddc0
import { MIN_SELLABLE_MARGIN } from "../economics";
import { getPlan, PRICE_ZONES, type PriceZoneId, planPricesIn } from "../plans";
=======
import { GROSS_RESUME_MARGIN_BAND, MIN_SELLABLE_MARGIN } from "../economics";
import { getPlan, PRICE_ZONES, type PriceZoneId, planPricesIn } from "../plans";
>>>>>>> origin/merge/alchemy-1210
import {
	ADDON_PRICE_FIELDS,
	type AddonPriceField,
	bookAddonPrices,
	bookPlanPrices,
	nextPriceStep,
	PLAN_PRICE_FIELDS,
	type PlanPriceField,
	type PriceBook,
	type PriceRounding,
	roundPriceUp,
	SEED_PRICE_BOOK,
} from "../price-book";
import {
	type PriceItem,
	priceForMargin,
	priceItems,
	snapshotZoneEconomicsFor,
} from "./items";

/**
 * Automatic repricing on a cost rise. An item below its target margin
 * gets a new price that restores the margin it had in the seed (the
 * static prices against the committed cost snapshot), never below the
 * item's `resumeAt` (its floor plus the band: {@link REPRICE_MIN_MARGIN}
 * for a gross item, 3% for a monthly cap), rounded up to the field's step
 * (x.99 for a monthly price). Prices are never lowered automatically.
 *
 * Zone prices are never stored: a plan's price in a zone is always its
 * Europe base price through `planPricesIn` (base × Hetzner's price
 * ratio for the plan there). A zone that needs more raises the base price
 * to the lowest step whose zone price is enough.
 */

/** Margin points above the floor a gross item needs to resume sales (no flapping). */
export const RESUME_MARGIN_BAND = GROSS_RESUME_MARGIN_BAND;

/** The lowest margin a repriced gross item gets (the floor plus the band). */
export const REPRICE_MIN_MARGIN = MIN_SELLABLE_MARGIN + RESUME_MARGIN_BAND;

/** Float tolerance for margin and price comparisons. */
export const MARGIN_EPSILON = 1e-9;

export interface PriceChange {
	field: PlanPriceField | AddonPriceField;
	id: string;
	kind: "plan" | "addon";
	/** The margin of the item that drove the change, before it. */
	marginBefore: number;
	newCents: number;
	oldCents: number;
	targetMargin: number;
	/** The price zone that drove a plan change (null for an add-on). */
	zone: PriceZoneId | null;
}

export interface Reprice {
	book: PriceBook;
	changes: PriceChange[];
}

let seedMarginCache: Map<string, number> | null = null;

/** Each item's margin in the seed: seed prices against the cost snapshot. */
export function seedMargins(): Map<string, number> {
	seedMarginCache ??= new Map(
		priceItems(snapshotZoneEconomicsFor(SEED_PRICE_BOOK), SEED_PRICE_BOOK).map(
			(item) => [item.key, item.margin]
		)
	);
	return seedMarginCache;
}

/** The margin an item is repriced to: its seed margin, at least its `resumeAt`. */
export function targetMargin(
	item: Pick<PriceItem, "key" | "resumeAt">,
	seeds: ReadonlyMap<string, number> = seedMargins()
): number {
	return Math.max(seeds.get(item.key) ?? 0, item.resumeAt);
}

/** Whether a sellable item is below its target margin. */
export function belowTarget(
	item: PriceItem,
	seeds: ReadonlyMap<string, number> = seedMargins()
): boolean {
	return (
		item.sellable && item.margin < targetMargin(item, seeds) - MARGIN_EPSILON
	);
}

/** The lowest step price at or above `required` (an add-on, or a base zone). */
function stepAtLeast(required: number, rounding: PriceRounding): number {
	return roundPriceUp(required, rounding);
}

/** The lowest Europe base price whose price in `zone` is at least `required`. */
function basePriceFor(
	book: PriceBook,
	item: PriceItem & { field: PlanPriceField; zone: PriceZoneId },
	required: number
): number {
	const plan = getPlan(item.id);
	if (!plan) {
		throw new Error(`Unknown plan "${item.id}"`);
	}
	const zone = PRICE_ZONES[item.zone];
	const [location] = zone.locations;
	if (!location) {
		throw new Error(`Price zone "${zone.id}" has no location`);
	}
	const rounding = PLAN_PRICE_FIELDS[item.field];
	const base = { ...plan, ...bookPlanPrices(book, plan.id) };
	const zonePrice = (basePrice: number) =>
		planPricesIn({ ...base, [item.field]: basePrice }, location)[item.field];
	// Start at base × ratio and step up (the asleep price does not scale,
	// and rounding up can make a lower step enough).
	let candidate = stepAtLeast(
		required / locationPriceRatio(plan, location),
		rounding
	);
	while (zonePrice(candidate) < required - MARGIN_EPSILON) {
		candidate = nextPriceStep(candidate, rounding);
	}
	return candidate;
}

/**
 * The next price book when any sellable item is below its target margin:
 * every such item raised to restore its target (a plan's base price takes
 * the highest any zone needs). Null when nothing needs a new price.
 */
export function repriceBook(input: {
	book: PriceBook;
	items: readonly PriceItem[];
	now: Date;
	seeds?: ReadonlyMap<string, number>;
}): Reprice | null {
	const seeds = input.seeds ?? seedMargins();
	const tables: Record<
		PriceItem["kind"],
		Record<string, Record<string, number>>
	> = {
		addon: structuredClone(input.book.addons),
		plan: structuredClone(input.book.plans),
	};
	const changes = new Map<string, PriceChange>();
	for (const item of input.items) {
		if (!belowTarget(item, seeds)) {
			continue;
		}
		const target = targetMargin(item, seeds);
		const candidate = raisedPrice(
			input.book,
			item,
			priceForMargin(item, target)
		);
		const current: Record<string, number> =
			item.kind === "plan"
				? bookPlanPrices(input.book, item.id)
				: bookAddonPrices(input.book, item.id);
		const oldCents = current[item.field] ?? 0;
		const changeKey = `${item.kind}:${item.id}:${item.field}`;
		const previous = changes.get(changeKey);
		if (candidate <= (previous?.newCents ?? oldCents) + MARGIN_EPSILON) {
			continue;
		}
		const table = tables[item.kind];
		table[item.id] = { ...current, ...table[item.id], [item.field]: candidate };
		changes.set(changeKey, {
			field: item.field,
			id: item.id,
			kind: item.kind,
			marginBefore: item.margin,
			newCents: candidate,
			oldCents,
			targetMargin: target,
			zone: item.zone,
		});
	}
	if (changes.size === 0) {
		return null;
	}
	return {
		book: {
			addons: tables.addon as PriceBook["addons"],
			plans: tables.plan as PriceBook["plans"],
			publishedAt: input.now.toISOString(),
			version: input.book.version + 1,
		},
		changes: [...changes.values()],
	};
}

/** The lowest step price of an item that charges at least `required`. */
function raisedPrice(
	book: PriceBook,
	item: PriceItem,
	required: number
): number {
	if (item.kind === "plan" && item.zone !== null) {
		return basePriceFor(
			book,
			{ ...item, field: item.field as PlanPriceField, zone: item.zone },
			required
		);
	}
	return stepAtLeast(
		required,
		ADDON_PRICE_FIELDS[item.field as AddonPriceField]
	);
}
