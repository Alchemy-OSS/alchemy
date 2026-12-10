import {
	type CapacityUnavailableDetails,
	CapacityUnavailableDetailsSchema,
	isPlanInStock,
	type PlanAvailabilityResponse,
	type SoldOutAlternative,
} from "@alchemy/shared/availability";
import {
	isLocationOpen,
	LOCATIONS,
	type LocationId,
	type LocationInfo,
	OPEN_LOCATION_LIST,
	type Plan,
	planAvailableIn,
} from "@alchemy/shared/plans";
import type { SalePauses } from "@alchemy/shared/sale-pauses";
import { soldOutAlternatives } from "@alchemy/shared/sold-out";

import { ApiRequestError } from "@/lib/api-request";

/**
<<<<<<< a627ddc0
 * Plan × region availability for the deploy wizard (v5 B3 sold out). Only
 * the open regions are shown (`isLocationOpen`). Without an availability response (older API, or
 * the request failed) every open pair counts as in stock; the API still
=======
 * Plan × region availability for the deploy wizard (v5 B3 sold out).
 * Every region is open; without an availability response (older API, or
 * the request failed) every pair counts as in stock, and the API still
>>>>>>> 6a64a865
 * refuses a sold-out create with 409 `capacity_unavailable`.
 */

export type PlanStock =
	/** Can be deployed now. */
	| "available"
	/** Open region, but Hetzner has no stock of the type there: waitlist. */
	| "sold_out"
<<<<<<< a627ddc0
	/** Not one of the open regions: never offered. */
=======
	/** The region is not open for new servers (none today). */
>>>>>>> 6a64a865
	| "region_closed"
	/** The plan is retired, or its server type does not exist there. */
	| "not_offered";

export function planStock(
	plan: Pick<Plan, "id" | "locations" | "sellable">,
	location: LocationId,
	availability?: Pick<PlanAvailabilityResponse, "plans"> | null
): PlanStock {
	if (!plan.sellable) {
		return "not_offered";
	}
	if (!isLocationOpen(location)) {
		return "region_closed";
	}
	if (!planAvailableIn(plan as Plan, location)) {
		return "not_offered";
	}
	if (availability && !isPlanInStock(availability, plan.id, location)) {
		return "sold_out";
	}
	return "available";
}

/** Whether a plan can be deployed in at least one open region right now. */
export function planInStockAnywhere(
	plan: Pick<Plan, "id" | "locations" | "sellable">,
	availability?: Pick<PlanAvailabilityResponse, "plans"> | null
): boolean {
	return OPEN_LOCATION_LIST.some(
		(location) => planStock(plan, location.id, availability) === "available"
	);
}

export interface RegionOption {
	location: LocationInfo;
	stock: PlanStock;
}

export interface RegionGroups {
	/** Open regions where the selected plan is offered (available or sold out). */
	open: RegionOption[];
	/** Open regions where the selected plan's server type does not exist. */
	unavailable: LocationInfo[];
}

/** Regions for the region step, grouped by what the user can do there. */
export function regionGroups(
	plan: Pick<Plan, "id" | "locations" | "sellable"> | undefined,
	availability?: Pick<PlanAvailabilityResponse, "plans"> | null
): RegionGroups {
<<<<<<< a627ddc0
	const openLocations = OPEN_LOCATION_LIST;
=======
	const openLocations = LOCATION_LIST.filter((location) =>
		isLocationOpen(location.id)
	);
>>>>>>> 6a64a865
	if (!plan) {
		return {
			open: openLocations.map((location) => ({
				location,
				stock: "available",
			})),
			unavailable: [],
		};
	}
	const open: RegionOption[] = [];
	const unavailable: LocationInfo[] = [];
	for (const location of openLocations) {
		const stock = planStock(plan, location.id, availability);
		if (stock === "not_offered") {
			unavailable.push(location);
		} else {
			open.push({ location, stock });
		}
	}
	return { open, unavailable };
<<<<<<< a627ddc0
}

/** Readable list of the open regions' cities ("Falkenstein, Nuremberg and Helsinki"). */
export function openRegionsSummary(): string {
	const cities = OPEN_LOCATION_LIST.map((location) => location.city);
	if (cities.length <= 1) {
		return cities.join("");
	}
	return `${cities.slice(0, -1).join(", ")} and ${cities.at(-1)}`;
=======
>>>>>>> 6a64a865
}

/**
 * What to buy instead of a plan that is sold out in a region: the
 * alternatives of the API's 409 answer when it sent them, otherwise the
 * same suggestions worked out from the live stock. `plans` are the plans
 * that run the chosen game, cheapest first. Without stock data nothing is
 * guessed.
 */
export function soldOutSuggestions(input: {
	availability: Pick<PlanAvailabilityResponse, "plans"> | null | undefined;
	details?: CapacityUnavailableDetails | null;
	location: LocationId;
	planId: string;
	plans: readonly Plan[];
	salePauses: SalePauses;
}): SoldOutAlternative[] {
	if (input.details?.alternatives) {
		return input.details.alternatives;
	}
	if (!input.availability) {
		return [];
	}
	return soldOutAlternatives({
		availability: input.availability,
		location: input.location,
		planId: input.planId,
		plans: input.plans,
		salePauses: input.salePauses,
	});
}

/** Details of a 409 `capacity_unavailable` (create/checkout), else null. */
export function capacityUnavailable(
	error: unknown
): CapacityUnavailableDetails | null {
	if (
		!(error instanceof ApiRequestError) ||
		error.code !== "capacity_unavailable"
	) {
		return null;
	}
	const parsed = CapacityUnavailableDetailsSchema.safeParse(error.details);
	return parsed.success ? parsed.data : null;
}

/** Customer-facing text for a capacity refusal. */
export function capacityMessage(details: CapacityUnavailableDetails): string {
	const { city } = LOCATIONS[details.location];
	switch (details.reason) {
		case "region_closed":
			return `New servers can be created in ${openRegionsSummary()}. Pick one of them.`;
		case "account_limit":
			return "We're at capacity for new servers right now. Please try again in a few minutes.";
		default:
			return `This plan is sold out in ${city} right now. Pick another region or a bigger plan, or join the waitlist.`;
	}
}
