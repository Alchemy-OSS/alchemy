import { z } from "zod";

import { ADDONS, type AddonDefinition, STATIC_IP_ADDON } from "./addons";
import {
	comparePlanPrices,
	PLAN_LIST,
	PLANS,
	type PlanPrices,
	SELLABLE_PLAN_LIST,
} from "./plans";

/**
 * The price book: every sell price, versioned. The platform's prices come
 * from the newest live price book in MongoDB (published by the price
 * watch); the static values in `plans.ts` and `addons.ts` are version 0,
 * the seed and the offline fallback.
 *
 * One accessor for every reader: {@link installPriceBook} writes the book's
 * prices into the shared plan and add-on tables (`PLANS`, `PLAN_LIST`,
 * `SELLABLE_PLAN_LIST`, `ADDONS`, `STATIC_IP_ADDON`), so every existing
 * reader, and the location prices of `planPricesIn` / `planInLocation`
 * (Europe base × Hetzner's ratio there), follow the current book without a
 * second price table. {@link currentPriceBook} returns the installed book.
 * The API installs the live book at boot and after each publish; the web
 * app installs the one `GET /api/catalog` returns.
 */

/** How a price is rounded up when it is raised. */
export type PriceRounding =
	/** Up to `decimals` places of a cent (hourly rates). */
	| { decimals: number; kind: "decimal" }
	/** Up to the next whole dollar minus one cent (2999 → 3099). */
	| { kind: "ninety_nine" };

/**
 * Every plan price field with its rounding. A new price field on plans
 * (for example a yearly price) is added here once and the book, the price
 * watch, the repricer and the Polar sync pick it up.
 */
export const PLAN_PRICE_FIELDS = {
	priceHibernatedHourlyCents: { decimals: 2, kind: "decimal" },
	priceHourlyCents: { decimals: 1, kind: "decimal" },
	priceMonthlyCents: { kind: "ninety_nine" },
} as const satisfies Record<keyof PlanPrices, PriceRounding>;
export type PlanPriceField = keyof typeof PLAN_PRICE_FIELDS;

/** The two prices of an add-on, in USD cents. */
export type AddonPrices = Pick<
	AddonDefinition,
	"priceHourlyCents" | "priceMonthlyCents"
>;

/** Every add-on price field with its rounding (see {@link PLAN_PRICE_FIELDS}). */
export const ADDON_PRICE_FIELDS = {
	priceHourlyCents: { decimals: 2, kind: "decimal" },
	priceMonthlyCents: { kind: "ninety_nine" },
} as const satisfies Record<keyof AddonPrices, PriceRounding>;
export type AddonPriceField = keyof typeof ADDON_PRICE_FIELDS;

export const PRICE_FIELD_LIST = {
	addon: Object.keys(ADDON_PRICE_FIELDS) as AddonPriceField[],
	plan: Object.keys(PLAN_PRICE_FIELDS) as PlanPriceField[],
};

const centsSchema = z.number().finite().positive();

export const PlanPricesSchema = z.object({
	priceHibernatedHourlyCents: centsSchema,
	priceHourlyCents: centsSchema,
	priceMonthlyCents: centsSchema.int(),
});

export const AddonPricesSchema = z.object({
	priceHourlyCents: centsSchema,
	priceMonthlyCents: centsSchema.int(),
});

/**
 * A price book version. Keys are plain strings (plan and add-on ids) so a
 * client that does not know a newer plan still parses it; ids it does not
 * know are ignored by {@link installPriceBook}.
 */
export const PriceBookSchema = z.object({
	addons: z.record(z.string(), AddonPricesSchema),
	plans: z.record(z.string(), PlanPricesSchema),
	/** ISO time the version was published (the seed: the release). */
	publishedAt: z.string(),
	/** 0 = the seed from `plans.ts` and `addons.ts`; increases by one per publish. */
	version: z.number().int().min(0),
});
export type PriceBook = z.infer<typeof PriceBookSchema>;

function pickPrices<T extends string>(
	source: Record<T, number>,
	fields: readonly T[]
): Record<T, number> {
	return Object.fromEntries(
		fields.map((field) => [field, source[field]])
	) as Record<T, number>;
}

/** Version 0: the static prices, captured before any book is installed. */
export const SEED_PRICE_BOOK: PriceBook = Object.freeze({
	addons: Object.fromEntries(
		ADDONS.map((addon) => [
			addon.id,
			pickPrices(addon, PRICE_FIELD_LIST.addon) as AddonPrices,
		])
	),
	plans: Object.fromEntries(
		Object.values(PLANS).map((plan) => [
			plan.id,
			pickPrices(plan, PRICE_FIELD_LIST.plan) as PlanPrices,
		])
	),
	publishedAt: "2026-11-28T00:00:00.000Z",
	version: 0,
});

let installed: PriceBook = SEED_PRICE_BOOK;

/** The installed price book (the seed until one is installed). */
export function currentPriceBook(): PriceBook {
	return installed;
}

/** A plan's prices in a book (the seed's for a plan the book lacks). */
export function bookPlanPrices(book: PriceBook, planId: string): PlanPrices {
	const prices = book.plans[planId] ?? SEED_PRICE_BOOK.plans[planId];
	if (!prices) {
		throw new Error(`No price for plan "${planId}"`);
	}
	return prices;
}

/** An add-on's prices in a book (the seed's for an add-on the book lacks). */
export function bookAddonPrices(book: PriceBook, addonId: string): AddonPrices {
	const prices = book.addons[addonId] ?? SEED_PRICE_BOOK.addons[addonId];
	if (!prices) {
		throw new Error(`No price for add-on "${addonId}"`);
	}
	return prices;
}

/**
 * Make `book` the platform's prices: write its plan and add-on prices into
 * the shared tables (ids it lacks keep their seed price) and re-sort the
 * plan lists cheapest first. Returns the installed book.
 */
export function installPriceBook(input: PriceBook): PriceBook {
	const book = PriceBookSchema.parse(input);
	for (const plan of Object.values(PLANS)) {
		Object.assign(plan, bookPlanPrices(book, plan.id));
	}
	for (const addon of [...ADDONS, STATIC_IP_ADDON]) {
		Object.assign(addon, bookAddonPrices(book, addon.id));
	}
	PLAN_LIST.sort(comparePlanPrices);
	SELLABLE_PLAN_LIST.sort(comparePlanPrices);
	installed = book;
	return book;
}

const FIELD_LABELS: Record<PlanPriceField | AddonPriceField, string> = {
	priceHibernatedHourlyCents: "per hour asleep",
	priceHourlyCents: "per hour running",
	priceMonthlyCents: "per month",
};

/** A price in customer words: "Spark plan, per month". */
export function priceLabel(
	kind: "plan" | "addon",
	id: string,
	field: string
): string {
	const name =
		kind === "plan"
			? `${PLANS[id as keyof typeof PLANS]?.name ?? id} plan`
			: (ADDONS.find((addon) => addon.id === id)?.name ?? id);
	const label = FIELD_LABELS[field as PlanPriceField] ?? field;
	return `${name}, ${label}`;
}

/** A price as customers read it: "$29.99", "$0.055" (hourly to its step). */
export function formatPrice(
	cents: number,
	kind: "plan" | "addon",
	field: string
): string {
	const rounding: PriceRounding | undefined =
		kind === "plan"
			? PLAN_PRICE_FIELDS[field as PlanPriceField]
			: ADDON_PRICE_FIELDS[field as AddonPriceField];
	const decimals =
		rounding?.kind === "decimal" ? Math.max(2, rounding.decimals + 2) : 2;
	return `$${(cents / 100).toFixed(decimals)}`;
}

/** Round a raised price up to its field's step. */
export function roundPriceUp(value: number, rounding: PriceRounding): number {
	if (rounding.kind === "ninety_nine") {
		return Math.ceil((value + 1) / 100) * 100 - 1;
	}
	const factor = 10 ** rounding.decimals;
	// Guard float noise (0.1 + 0.2) before rounding up.
	return Math.ceil(Math.round(value * factor * 1e6) / 1e6) / factor;
}

/** The next price step above `value` (one cent, one dollar, ...). */
export function nextPriceStep(value: number, rounding: PriceRounding): number {
	return rounding.kind === "ninety_nine"
		? value + 100
		: roundPriceUp(value + 10 ** -rounding.decimals, rounding);
}

/** One price that differs between two books. */
export interface PriceDiff {
	field: PlanPriceField | AddonPriceField;
	id: string;
	kind: "plan" | "addon";
	newCents: number;
	oldCents: number;
}

function tableDiff<F extends string>(
	kind: PriceDiff["kind"],
	from: Readonly<Record<string, Record<F, number>>>,
	to: Readonly<Record<string, Record<F, number>>>,
	fields: readonly F[]
): PriceDiff[] {
	return Object.entries(to).flatMap(([id, prices]) => {
		const before = from[id];
		if (!before) {
			return [];
		}
		return fields
			.filter((field) => before[field] !== prices[field])
			.map((field) => ({
				field: field as PriceDiff["field"],
				id,
				kind,
				newCents: prices[field],
				oldCents: before[field],
			}));
	});
}

/**
 * Every price that differs from `from` to `to` (ids `from` lacks compare
 * against the seed; ids the seed lacks too are skipped). A version
 * published on top of a pending one carries both rises.
 */
export function priceBookDiff(from: PriceBook, to: PriceBook): PriceDiff[] {
	return [
		...tableDiff(
			"plan",
			{ ...SEED_PRICE_BOOK.plans, ...from.plans },
			to.plans,
			PRICE_FIELD_LIST.plan
		),
		...tableDiff(
			"addon",
			{ ...SEED_PRICE_BOOK.addons, ...from.addons },
			to.addons,
			PRICE_FIELD_LIST.addon
		),
	];
}
