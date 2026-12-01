import { ADDONS, getAddon } from "@alchemy/shared/addons";
import {
	getPlan,
	pricePerMinuteCents,
	SELLABLE_PLAN_LIST,
	USAGE_MINIMUM_EVENT_NAME,
} from "@alchemy/shared/plans";
import {
	bookAddonPrices,
	bookPlanPrices,
	type PriceBook,
} from "@alchemy/shared/price-book";

import { USAGE_EVENT_NAME } from "../billing/usage";

/**
 * The Polar catalog a price book needs, per billing mode: what the Polar
 * sync creates or brings up to date. Pure.
 *
 * - Subscription billing: one monthly product per sellable plan (a fixed
 *   price, the plan's monthly price) and one per add-on (its monthly price).
 * - Usage billing: one monthly product per sellable plan with a metered
 *   price per meter: the plan's running and asleep minutes, every add-on's
 *   minutes, and the monthly minimum (one cent per unit).
 *
 * Prices are the Europe base prices: billing charges no other zone yet
 * (see the unit economics docs).
 */

/** `POLAR_PRODUCTS` slug and catalog key of a product. */
export interface ProductSpec {
	/** `plan:<id>` or `addon:<id>`. */
	key: string;
	name: string;
	prices: PriceSpec[];
	/** `POLAR_PRODUCTS` key (the plan's or add-on's `polarSlug`). */
	slug: string;
}

export type PriceSpec =
	| { amountCents: number; kind: "fixed" }
	/** Cents per unit as Polar's decimal string (up to 12 places). */
	| { kind: "metered"; meterKey: string; unitAmount: string };

export interface MeterSpec {
	/** Event metadata to match (keys are used as is, no `metadata.` prefix). */
	clauses: { property: string; value: string }[];
	/** `meter:<planId>:<state>`, `meter:addon:<state>` or `meter:minimum`. */
	key: string;
	name: string;
	/** The summed event property. */
	sumOf: string;
}

export interface PolarCatalogSpec {
	meters: MeterSpec[];
	products: ProductSpec[];
}

const DECIMALS = 12;

/** Cents per minute of an hourly price, rounded up at Polar's 12 places. */
export function perMinuteAmount(hourlyCents: number): string {
	const scale = 10 ** DECIMALS;
	const value = pricePerMinuteCents(hourlyCents);
	return (Math.ceil(Math.round(value * scale * 1000) / 1000) / scale).toFixed(
		DECIMALS
	);
}

const runtimeMeter = (
	key: string,
	name: string,
	clauses: { property: string; value: string }[]
): MeterSpec => ({
	clauses: [{ property: "name", value: USAGE_EVENT_NAME }, ...clauses],
	key,
	name,
	sumOf: "minutes",
});

/** The meters usage billing needs (they never change with a price). */
export function usageMeters(): MeterSpec[] {
	return [
		...SELLABLE_PLAN_LIST.flatMap((plan) =>
			(
				[
					["running", "running"],
					["hibernated", "asleep"],
				] as const
			).map(([state, label]) =>
				runtimeMeter(
					`meter:${plan.id}:${state}`,
					`${plan.name} minutes ${label}`,
					[
						{ property: "planId", value: plan.id },
						{ property: "state", value: state },
					]
				)
			)
		),
		...ADDONS.map((addon) =>
			runtimeMeter(`meter:addon:${addon.meterState}`, `${addon.name} minutes`, [
				{ property: "state", value: addon.meterState },
			])
		),
		{
			clauses: [{ property: "name", value: USAGE_MINIMUM_EVENT_NAME }],
			key: "meter:minimum",
			name: "Monthly minimum shortfall",
			sumOf: "cents",
		},
	];
}

/** The catalog of `book` for a billing mode (empty when billing is off). */
export function polarCatalogFor(
	book: PriceBook,
	mode: "subscription" | "usage" | "disabled"
): PolarCatalogSpec {
	if (mode === "disabled") {
		return { meters: [], products: [] };
	}
	if (mode === "subscription") {
		return {
			meters: [],
			products: [
				...SELLABLE_PLAN_LIST.map((plan) => ({
					key: `plan:${plan.id}`,
					name: `${plan.name} plan`,
					prices: [
						{
							amountCents: bookPlanPrices(book, plan.id).priceMonthlyCents,
							kind: "fixed" as const,
						},
					],
					slug: plan.polarSlug,
				})),
				...ADDONS.map((addon) => ({
					key: `addon:${addon.id}`,
					name: addon.name,
					prices: [
						{
							amountCents: bookAddonPrices(book, addon.id).priceMonthlyCents,
							kind: "fixed" as const,
						},
					],
					slug: addon.polarSlug,
				})),
			],
		};
	}
	const addonPrices: PriceSpec[] = ADDONS.map((addon) => ({
		kind: "metered",
		meterKey: `meter:addon:${addon.meterState}`,
		unitAmount: perMinuteAmount(
			bookAddonPrices(book, addon.id).priceHourlyCents
		),
	}));
	return {
		meters: usageMeters(),
		products: SELLABLE_PLAN_LIST.map((plan) => {
			const prices = bookPlanPrices(book, plan.id);
			return {
				key: `plan:${plan.id}`,
				name: `${plan.name} plan`,
				prices: [
					{
						kind: "metered",
						meterKey: `meter:${plan.id}:running`,
						unitAmount: perMinuteAmount(prices.priceHourlyCents),
					},
					{
						kind: "metered",
						meterKey: `meter:${plan.id}:hibernated`,
						unitAmount: perMinuteAmount(prices.priceHibernatedHourlyCents),
					},
					...addonPrices,
					{
						kind: "metered",
						meterKey: "meter:minimum",
						unitAmount: (1).toFixed(DECIMALS),
					},
				],
				slug: plan.polarSlug,
			};
		}),
	};
}

/** The `POLAR_PRODUCTS` slug of a catalog key (`plan:spark`, `addon:static-ip`); null for meters and unknown ids. */
export function productSlug(key: string): string | null {
	const [kind, id = ""] = key.split(":");
	if (kind === "plan") {
		return getPlan(id)?.polarSlug ?? null;
	}
	return kind === "addon" ? (getAddon(id)?.polarSlug ?? null) : null;
}

/**
 * Add product ids the sync created (or found in `polar_catalog`) to
 * `POLAR_PRODUCTS` for slugs it does not map, so checkout and plan
 * changes use them. Ids from the environment always win.
 */
export function addProductIds(
	products: Record<string, string>,
	ids: Iterable<[string, string]>
): void {
	for (const [slug, id] of ids) {
		if (!products[slug]) {
			products[slug] = id;
		}
	}
}
