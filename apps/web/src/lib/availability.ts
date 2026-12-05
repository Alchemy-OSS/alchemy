import {
	type CapacityUnavailableDetails,
	CapacityUnavailableDetailsSchema,
	isPlanInStock,
	type PlanAvailabilityResponse,
} from "@alchemy/shared/availability";
import {
	isLocationOpen,
	LOCATION_LIST,
	LOCATIONS,
	type LocationId,
	type LocationInfo,
	type Plan,
	planAvailableIn,
} from "@alchemy/shared/plans";

import { ApiRequestError } from "@/lib/api";

/**
 * Plan × region availability for the deploy wizard (v5 B3 sold out).
 * Every region is open; without an availability response (older API, or
 * the request failed) every pair counts as in stock, and the API still
 * refuses a sold-out create with 409 `capacity_unavailable`.
 */

export type PlanStock =
	/** Can be deployed now. */
	| "available"
	/** Open region, but Hetzner has no stock of the type there: waitlist. */
	| "sold_out"
	/** The region is not open for new servers (none today). */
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
	return LOCATION_LIST.some(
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
	const openLocations = LOCATION_LIST.filter((location) =>
		isLocationOpen(location.id)
	);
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
			return `${city} isn't open yet. Join the waitlist and we'll email you when it opens.`;
		case "account_limit":
			return "We're at capacity for new servers right now. Please try again later or join the waitlist.";
		default:
			return `This plan is sold out in ${city} right now. Pick another region or join the waitlist.`;
	}
}
