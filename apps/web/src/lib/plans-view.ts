import { currentCatalogPrices } from "@alchemy/shared/catalog-prices";
import type { GameDefinition } from "@alchemy/shared/games";
import { planInLocation } from "@alchemy/shared/location-prices";
import { currentOpenLocations } from "@alchemy/shared/open-locations";
import {
	BASE_PRICE_ZONE,
	formatCents,
	getPlan,
	LOCATION_LIST,
	type LocationId,
	LocationIdSchema,
	type LocationInfo,
	type Plan,
	type PlanId,
	type PlanPrices,
	PRICE_ZONE_LIST,
	type PriceZone,
	planAvailableIn,
	planSellableIn,
	planSupportsGame,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import { BILLED_PER_STARTED_HOUR, USAGE_MINIMUM_NOTE } from "@/lib/copy";
import { formatRate } from "@/lib/format";

export type BillingMode = "subscription" | "usage" | "free";

/**
 * The plan marked "Popular" (v3 U1): the middle tier of the price-sorted
 * list of plans on sale (v5 B1: retired plans never get the badge).
 */
export function popularPlanId(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST
): PlanId {
	const middle = plans[Math.floor((plans.length - 1) / 2)];
	if (!middle) {
		throw new Error("No plans configured");
	}
	return middle.id;
}

export const POPULAR_PLAN_ID: PlanId = popularPlanId();

/** Whether `plan` is the one plan recommended (star badge) for `game`. */
export function isRecommendedPlan(
	plan: Pick<Plan, "id">,
	game: Pick<GameDefinition, "recommendedPlan"> | undefined
): boolean {
	return Boolean(game && game.recommendedPlan === plan.id);
}

/**
 * The plan preselected in the deploy wizard for `game`: its recommended plan
 * when that plan is on sale, runs the game (and is sold in `location`, if
 * one is chosen), otherwise the cheapest sellable plan that does. Null when
 * no sellable plan runs the game there.
 */
export function defaultPlanFor(
	game: GameDefinition,
	location: LocationId | null = null
): PlanId | null {
	const fits = (plan: Plan) =>
		planSupportsGame(plan, game) &&
		(location === null ? planOnSale(plan) : planSellableIn(plan, location));
	const recommended = getPlan(game.recommendedPlan);
	if (recommended && fits(recommended)) {
		return recommended.id;
	}
	return SELLABLE_PLAN_LIST.find(fits)?.id ?? null;
}

/**
 * A server's (or deploy draft's) plan as sold in its location (prices,
 * server type, vCPU, disk); the Europe plan when the location is unknown.
 */
export function serverPlan(server: {
	location?: string | null;
	planId: string | null;
}): Plan | undefined {
	const plan = server.planId ? getPlan(server.planId) : undefined;
	const location = LocationIdSchema.safeParse(server.location);
	return plan && location.success ? planInLocation(plan, location.data) : plan;
}

/** The plan a server moves to at its renewal, priced in its location. */
export function pendingServerPlan(server: {
	location?: string | null;
	pendingPlanId?: string | null;
}): Plan | undefined {
	return serverPlan({ ...server, planId: server.pendingPlanId ?? null });
}

/**
 * The open regions of `open` (the installed ones by default), in location
 * list order. Views pass the list from `useOpenRegions`, so they re-render
 * when the live catalog changes it.
 */
function openInfos(open: readonly LocationId[]): LocationInfo[] {
	return LOCATION_LIST.filter((location) => open.includes(location.id));
}

/**
 * Whether a plan is on sale in at least one open region. A plan with no
 * server size in any open region (Extra Large on Azure) is not shown.
 */
export function planOnSale(
	plan: Plan,
	open: readonly LocationId[] = currentOpenLocations()
): boolean {
	return plan.sellable && open.some((id) => planAvailableIn(plan, id));
}

/** The plans of `plans` on sale in an open region, in their order. */
export function plansOnSale(
	plans: readonly Plan[] = SELLABLE_PLAN_LIST,
	open: readonly LocationId[] = currentOpenLocations()
): Plan[] {
	return plans.filter((plan) => planOnSale(plan, open));
}

/**
 * The price zones as the site names them, Europe first. The "sin" zone
 * spans Asia and Australia, so it shows as "Asia-Pacific" (its shared
 * name stays "Singapore": Polar's products are named after it).
 */
export const SHOWN_ZONES: readonly PriceZone[] = PRICE_ZONE_LIST.map((zone) =>
	zone.id === "sin" ? { ...zone, name: "Asia-Pacific" } : zone
);

/** The regions a plan can be deployed in today. */
export function planRegions(plan: Plan): LocationInfo[] {
	return openInfos(currentOpenLocations()).filter((location) =>
		planSellableIn(plan, location.id)
	);
}

/**
 * One price zone of a plan: its open locations, the plan as sold there,
 * and what the zone adds to the Europe base price. Hetzner charges more
 * outside Europe, so the add-on follows Hetzner's price for the plan's
 * server in that zone.
 */
export interface PlanZonePrice {
	/** What the zone adds to the base, per running hour, in cents. */
	extraHourlyCents: number;
	/** What the zone adds to the base, per month, in cents. */
	extraMonthlyCents: number;
	/** Open locations of the zone that run this plan. */
	locations: LocationInfo[];
	/** Whether a new server of this plan can be deployed in the zone today. */
	open: boolean;
	/** The plan with the zone's prices, server type and specs. */
	plan: Plan;
	/** Where the zone's server differs from Europe's ("3 vCPU (Europe 2)"). */
	specNotes: string[];
	zone: PriceZone;
}

/**
 * Where a plan runs, one row per price zone (Europe first), each with its
 * add-on over the Europe price and its specs there. Only open regions
 * count (`isLocationOpen`, read at call time so a catalog install changes
 * it): a zone without one is left out. `open` is false for a retired
 * plan, which is not sold anywhere.
 */
export function planZonePrices(
	plan: Plan,
	openIds: readonly LocationId[] = currentOpenLocations()
): PlanZonePrice[] {
	const open = openInfos(openIds);
	const rows = SHOWN_ZONES.flatMap((zone) => {
		const locations = open.filter(
			(location) =>
				zone.locations.includes(location.id) &&
				planAvailableIn(plan, location.id)
		);
		const [first] = locations;
		if (!first) {
			return [];
		}
		const zonePlan = planInLocation(plan, first.id);
		return [
			{
				extraHourlyCents: Math.max(
					0,
					zonePlan.priceHourlyCents - plan.priceHourlyCents
				),
				extraMonthlyCents: Math.max(
					0,
					zonePlan.priceMonthlyCents - plan.priceMonthlyCents
				),
				locations,
				open: plan.sellable,
				plan: zonePlan,
				specNotes: [] as string[],
				zone,
			},
		];
	});
	// Specs are compared with the server Europe sells today (an Azure size
	// once Europe is on Azure), so the Europe row itself never has a note.
	const europe = rows.find((row) => row.zone.id === BASE_PRICE_ZONE)?.plan;
	for (const row of rows) {
		row.specNotes = zoneSpecNotes(europe ?? plan, row.plan);
	}
	return rows;
}

/**
 * The plan as sold in the first open zone that runs it (Europe first), so
 * its server type is the one a customer gets; the plan itself where no open
 * region runs it.
 */
export function planAsSold(
	plan: Plan,
	open: readonly LocationId[] = currentOpenLocations()
): Plan {
	return planZonePrices(plan, open)[0]?.plan ?? plan;
}

/**
 * What a zone row of a plan card says: "Base price" in Europe, else the
 * zone's add-on ("+$19.00/mo" monthly, "+$0.035/h" hourly).
 */
export function zonePriceLabel(
	row: Pick<PlanZonePrice, "extraHourlyCents" | "extraMonthlyCents">,
	billing: "monthly" | "usage"
): string {
	if (billing === "monthly") {
		return row.extraMonthlyCents > 0
			? `+${formatCents(row.extraMonthlyCents)}/mo`
			: "Base price";
	}
	return row.extraHourlyCents > 0
		? `+${formatRate(row.extraHourlyCents)}/h`
		: "Base price";
}

/**
 * The specs of a plan as sold in another zone that differ from Europe's
 * ("3 vCPU (Europe 2)", "240 GB system disk (Europe 320)"). Memory and the
 * world storage are the same everywhere; Hetzner's US servers differ in
 * vCPU and system disk.
 */
export function zoneSpecNotes(
	base: Pick<Plan, "diskGb" | "vcpu">,
	there: Pick<Plan, "diskGb" | "vcpu">
): string[] {
	return [
		there.vcpu === base.vcpu
			? null
			: `${there.vcpu} vCPU (Europe ${base.vcpu})`,
		there.diskGb === base.diskGb
			? null
			: `${there.diskGb} GB system disk (Europe ${base.diskGb})`,
	].filter((note): note is string => note !== null);
}

/** Where a plan can be deployed today ("Europe and United States"). */
export function planRegionsLabel(
	plan: Plan,
	open: readonly LocationId[] = currentOpenLocations()
): string {
	const zones = planZonePrices(plan, open)
		.filter((row) => row.open)
		.map((row) => row.zone.name);
	return zones.length === 0 ? "Not on sale" : joinList(zones);
}

/** "a, b and c" (an Oxford-free list for copy). */
function joinList(items: readonly string[]): string {
	return items.length <= 1
		? (items[0] ?? "")
		: `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The price zones with an open location, Europe first. */
export function openPriceZones(): PriceZone[] {
	const open = openInfos(currentOpenLocations());
	return SHOWN_ZONES.filter((zone) =>
		open.some((location) => zone.locations.includes(location.id))
	);
}

/**
 * Every open region with its open cities, for copy: "Europe (Falkenstein,
 * Nuremberg and Helsinki)", and once more regions open "..., the United
 * States (Ashburn, VA and Hillsboro, OR) and Singapore".
 */
export function regionCitiesSummary(): string {
	const open = openInfos(currentOpenLocations());
	return joinList(
		openPriceZones().map((zone) => {
			const cities = open
				.filter((location) => zone.locations.includes(location.id))
				.map((location) => location.city);
			const name = zone.id === "us" ? `the ${zone.name}` : zone.name;
			return cities.length === 1 && cities[0] === zone.name
				? name
				: `${name} (${joinList(cities)})`;
		})
	);
}

/**
 * The deploy plan step's price line. With a region chosen, its prices; with
 * none yet, the Europe base, naming only the open regions that cost more
 * (none at launch, when Europe sells in Helsinki alone). Usage billing adds
 * the hourly rule and the monthly minimum.
 */
export function planStepPriceNote(
	region: Pick<LocationInfo, "city"> | undefined,
	billing: BillingMode
): string {
	const pricier = openPriceZones()
		.filter((zone) => zone.id !== BASE_PRICE_ZONE)
		.map((zone) => (zone.id === "us" ? `the ${zone.name}` : zone.name));
	let note = "Prices in Europe.";
	if (region) {
		note = `Prices in ${region.city}.`;
	} else if (pricier.length > 0) {
		const names = joinList(pricier);
		const verb = pricier.length === 1 ? "costs" : "cost";
		note = `${note} ${names.charAt(0).toUpperCase()}${names.slice(1)} ${verb} more; the next step shows each region's price.`;
	}
	return billing === "usage"
		? `${note} ${BILLED_PER_STARTED_HOUR} ${USAGE_MINIMUM_NOTE}`
		: note;
}

/**
 * What a location adds to a plan's Europe price ("+$24.00/mo", "+$0.04/h"),
 * or "Base price" where it adds nothing. Usage billing shows the hourly
 * add-on, every other mode the monthly one. Undefined where the plan's
 * server type is not sold, so no price is promised there.
 */
export function locationExtraLabel(
	plan: Plan,
	location: LocationId,
	billing: BillingMode
): string | undefined {
	if (!planAvailableIn(plan, location)) {
		return undefined;
	}
	const there = planInLocation(plan, location);
	if (billing === "usage") {
		const extra = there.priceHourlyCents - plan.priceHourlyCents;
		return extra > 0 ? `+${formatRate(extra)}/h` : "Base price";
	}
	const extra = there.priceMonthlyCents - plan.priceMonthlyCents;
	return extra > 0 ? `+${formatCents(extra)}/mo` : "Base price";
}

/** Cities in a line of text ("Falkenstein, Helsinki and Nuremberg"). */
export function citiesLabel(locations: readonly Pick<LocationInfo, "city">[]) {
	return joinList(locations.map((location) => location.city));
}

/** Short plan name without the "(dedicated vCPU)" suffix ("Large Dedicated"). */
export function shortPlanName(plan: Pick<Plan, "name">): string {
	return plan.name.split(" (")[0] ?? plan.name;
}

/** Whether billing is off (a self-hosted platform, `BILLING_MODE=disabled`). */
export function isFreeBilling(mode: BillingMode | undefined): boolean {
	return mode === "free";
}

/**
 * Whether the public pages show hourly prices and promise paying by the
 * hour. The hosted service (`subscription`) sells monthly plans only, so
 * its pages show no hourly price or claim. Hourly billing (`usage`) and
 * free platforms (`BILLING_MODE=disabled`) keep the hourly content. With
 * no catalog yet (`null`, e.g. a build while the API is down) the pages
 * stay as before until the next revalidation brings the live mode.
 * Defaults to the installed catalog.
 */
export function showsHourly(
	mode: BillingMode | null | undefined = currentCatalogPrices().billingMode
): boolean {
	return mode !== "subscription";
}

/** Said once next to a price that nobody is charged. */
export const FREE_PRICE_LABEL = "Nothing to pay";

/**
 * A plan's price as one short label in the billing mode shown: "$0.035/h"
 * on usage billing, otherwise "$19.99/mo". Pass the prices of the region
 * (`planPricesIn`) where a region is chosen.
 */
export function planPriceLabel(
	prices: Pick<PlanPrices, "priceHourlyCents" | "priceMonthlyCents">,
	billingMode: BillingMode
): string {
	return billingMode === "usage"
		? `${formatRate(prices.priceHourlyCents)}/h`
		: `${formatCents(prices.priceMonthlyCents)}/mo`;
}
