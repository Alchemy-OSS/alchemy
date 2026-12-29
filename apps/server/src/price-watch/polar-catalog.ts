import { ADDONS, getAddon } from "@alchemy/shared/addons";
import {
	planPricesIn,
	planZoneKey,
	zoneLocation,
} from "@alchemy/shared/location-prices";
import { isPriceZoneOpen } from "@alchemy/shared/open-locations";
import {
	getPlan,
	isFlatPricePlan,
	type Plan,
	type PlanPrices,
	PRICE_ZONE_LIST,
	type PriceZone,
	PriceZoneIdSchema,
	planZoneSlug,
	pricePerMinuteCents,
	SELLABLE_PLAN_LIST,
	USAGE_MINIMUM_EVENT_NAME,
} from "@alchemy/shared/plans";
import {
	bookAddonPrices,
	bookPlanPrices,
	type PriceBook,
} from "@alchemy/shared/price-book";
import { USAGE_EVENT_NAME, usageEventName } from "../billing/usage-zones";

/**
 * The Polar catalog a price book needs, per billing mode: what the Polar
 * sync creates or brings up to date. Pure.
 *
 * - Subscription billing: one monthly product per sellable plan and price
 *   zone (a fixed price, the plan's monthly price there: `planZoneSlug`,
 *   `planZoneKey`) and one per add-on (its monthly price, the same in every
 *   zone).
 * - Usage billing: one monthly product per sellable plan with a metered
 *   price per meter: the plan's running minutes in each price zone (each
 *   at that zone's hourly price), its asleep minutes, every add-on's
 *   minutes, and the monthly minimum (one cent per unit). Asleep and
 *   add-on minutes cost the same in every zone, so they keep one meter.
 *
 * Zone prices are never stored: they come from the book's Europe base
 * prices through `planPricesIn` (Hetzner's price ratio per plan).
 */

/** `POLAR_PRODUCTS` slug and catalog key of a product. */
export interface ProductSpec {
	/** `plan:<id>`, `plan:<id>:<zone>` (`planZoneKey`) or `addon:<id>`. */
	key: string;
	name: string;
	prices: PriceSpec[];
	/** `POLAR_PRODUCTS` key (`planZoneSlug`, or the add-on's `polarSlug`). */
	slug: string;
}

export type PriceSpec =
	| { amountCents: number; kind: "fixed" }
	/** Cents per unit as Polar's decimal string (up to 12 places). */
	| { kind: "metered"; meterKey: string; unitAmount: string };

export interface MeterSpec {
	/** Event metadata to match (keys are used as is, no `metadata.` prefix). */
	clauses: { property: string; value: string }[];
	/**
	 * `meter:<planId>:<state>`, `meter:<planId>:running:<zone>` (running
	 * minutes outside Europe), `meter:addon:<state>` or `meter:minimum`.
	 */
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
	clauses: { property: string; value: string }[],
	eventName = USAGE_EVENT_NAME
): MeterSpec => ({
	clauses: [{ property: "name", value: eventName }, ...clauses],
	key,
	name,
	sumOf: "minutes",
});

/**
 * The meter of a plan's running minutes in a price zone: Europe keeps
 * `meter:<plan>:running`, other zones count their own event
 * (`usageEventName`) in `meter:<plan>:running:<zone>`.
 */
export function runningMeterKey(planId: string, zone: PriceZone): string {
	return zone.id === "eu"
		? `meter:${planId}:running`
		: `meter:${planId}:running:${zone.id}`;
}

/** The meters usage billing needs (they never change with a price). */
export function usageMeters(): MeterSpec[] {
	return [
		...SELLABLE_PLAN_LIST.flatMap((plan) => [
			...PRICE_ZONE_LIST.map((zone) =>
				runtimeMeter(
					runningMeterKey(plan.id, zone),
					zone.id === "eu"
						? `${plan.name} minutes running`
						: `${plan.name} minutes running (${zone.name})`,
					[
						{ property: "planId", value: plan.id },
						{ property: "state", value: "running" },
					],
					usageEventName("running", zone.id)
				)
			),
			runtimeMeter(
				`meter:${plan.id}:hibernated`,
				`${plan.name} minutes asleep`,
				[
					{ property: "planId", value: plan.id },
					{ property: "state", value: "hibernated" },
				]
			),
		]),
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

/** The zones a plan has a fixed-price product in: one for a flat-priced plan. */
const productZones = (plan: Plan): readonly PriceZone[] =>
	isFlatPricePlan(plan.id)
		? PRICE_ZONE_LIST.filter((zone) => zone.id === "eu")
		: PRICE_ZONE_LIST;

/** The catalog of `book` for a billing mode (empty when billing is off). */
export function polarCatalogFor(
	book: PriceBook,
	mode: "subscription" | "usage" | "disabled",
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): PolarCatalogSpec {
	if (mode === "disabled") {
		return { meters: [], products: [] };
	}
	if (mode === "subscription") {
		return {
			meters: [],
			products: [
				...plans.flatMap((plan) =>
					productZones(plan).map((zone) => ({
						key: planZoneKey(plan.id, zone.id),
						name:
							zone.id === "eu"
								? `${plan.name} plan`
								: `${plan.name} plan (${zone.name})`,
						prices: [
							{
								amountCents: bookPricesIn(book, plan, zone).priceMonthlyCents,
								kind: "fixed" as const,
							},
						],
						slug: planZoneSlug(plan, zone.id),
					}))
				),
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
					...PRICE_ZONE_LIST.map(
						(zone): PriceSpec => ({
							kind: "metered",
							meterKey: runningMeterKey(plan.id, zone),
							unitAmount: perMinuteAmount(
								bookPricesIn(book, plan, zone).priceHourlyCents
							),
						})
					),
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

/** A plan's prices in a price zone from the book's Europe base prices. */
function bookPricesIn(
	book: PriceBook,
	plan: Plan,
	zone: PriceZone
): PlanPrices {
	return planPricesIn(
		{ ...plan, ...bookPlanPrices(book, plan.id) },
		zoneLocation(zone)
	);
}

/**
 * The `POLAR_PRODUCTS` slug of a catalog key (`plan:spark`,
 * `plan:spark:us`, `addon:static-ip`); null for meters and unknown ids.
 */
export function productSlug(key: string): string | null {
	const [kind, id = "", zone] = key.split(":");
	if (kind === "plan") {
		const plan = getPlan(id);
		const zoneId = PriceZoneIdSchema.safeParse(zone ?? "eu");
		return plan && zoneId.success ? planZoneSlug(plan, zoneId.data) : null;
	}
	return kind === "addon" ? (getAddon(id)?.polarSlug ?? null) : null;
}

/**
 * Whether a catalog product is on sale now: add-ons and Europe's plan
 * products always, another zone's plan product only while that zone is
 * open. The sync still keeps every zone's product in Polar so a zone can
 * open; a closed zone refuses checkout, and `refreshOpenLocations` logs
 * why a zone listed in `OPEN_PRICE_ZONES` stays closed.
 */
export function productOnSale(key: string): boolean {
	const [kind, , zone] = key.split(":");
	if (kind !== "plan" || zone === undefined) {
		return true;
	}
	const zoneId = PriceZoneIdSchema.safeParse(zone);
	return zoneId.success && isPriceZoneOpen(zoneId.data);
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
