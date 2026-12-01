import {
	type CapacityUnavailableDetails,
	CapacityUnavailableDetailsSchema,
	isPlanInStock,
	type PlanAvailabilityResponse,
	type SoldOutAlternative,
} from "@alchemy/shared/availability";
import {
	LOCATION_LIST,
	LOCATIONS,
	type LocationId,
	type LocationInfo,
	type Plan,
	planSellableIn,
} from "@alchemy/shared/plans";
import { soldOutAlternatives } from "@alchemy/shared/sold-out";

import { ApiRequestError } from "@/lib/api";

/**
 * Plan × region availability for the deploy wizard (v5 B3 sold out). Every
 * region sells every sellable plan at its own prices. Without an
 * availability response (older API, or the request failed) every pair
 * counts as in stock; the API still refuses a sold-out create with 409
 * `capacity_unavailable`.
 */

export type PlanStock =
	/** Can be deployed now. */
	| "available"
	/** Hetzner has no stock of the plan's server type there right now. */
	| "sold_out"
	/** The plan is retired, or its server type does not exist there. */
	| "not_offered";

type StockPlan = Pick<
	Plan,
	"id" | "locationServerTypes" | "locations" | "sellable"
>;

export function planStock(
	plan: StockPlan,
	location: LocationId,
	availability?: Pick<PlanAvailabilityResponse, "plans"> | null
): PlanStock {
	if (!planSellableIn(plan as Plan, location)) {
		return "not_offered";
	}
	if (availability && !isPlanInStock(availability, plan.id, location)) {
		return "sold_out";
	}
	return "available";
}

/** Whether a plan can be deployed in at least one region right now. */
export function planInStockAnywhere(
	plan: StockPlan,
	availability?: Pick<PlanAvailabilityResponse, "plans"> | null
): boolean {
	return LOCATION_LIST.some(
		(location) => planStock(plan, location.id, availability) === "available"
	);
}

export interface RegionOption {
	location: LocationInfo;
	stock: PlanStock;
}

export interface RegionGroups {
	/** Regions where the selected plan is offered (available or sold out). */
	offered: RegionOption[];
	/** Regions where the selected plan's server type does not exist. */
	unavailable: LocationInfo[];
}

/** Regions for the region step, grouped by what the user can do there. */
export function regionGroups(
	plan: StockPlan | undefined,
	availability?: Pick<PlanAvailabilityResponse, "plans"> | null
): RegionGroups {
	if (!plan) {
		return {
			offered: LOCATION_LIST.map((location) => ({
				location,
				stock: "available",
			})),
			unavailable: [],
		};
	}
	const offered: RegionOption[] = [];
	const unavailable: LocationInfo[] = [];
	for (const location of LOCATION_LIST) {
		const stock = planStock(plan, location.id, availability);
		if (stock === "not_offered") {
			unavailable.push(location);
		} else {
			offered.push({ location, stock });
		}
	}
	return { offered, unavailable };
}

/**
 * What to buy instead of a plan that is sold out in a region: the
 * alternatives of the API's 409 answer when it sent them, otherwise the
 * same suggestions worked out from the live stock (`plans` are the plans
 * that run the chosen game, cheapest first).
 */
export function soldOutSuggestions(input: {
	availability: Pick<PlanAvailabilityResponse, "plans"> | null | undefined;
	details?: CapacityUnavailableDetails | null;
	location: LocationId;
	planId: string;
	plans: readonly Plan[];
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
	if (details.reason === "account_limit") {
		return "We're at capacity for new servers right now. Please try again in a little while.";
	}
	const { city } = LOCATIONS[details.location];
	return `This plan is sold out in ${city} right now. Pick another region or a bigger plan.`;
}
