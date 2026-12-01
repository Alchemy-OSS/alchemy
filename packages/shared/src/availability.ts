import { z } from "zod";

import {
	type LocationId,
	LocationIdSchema,
	PLAN_LIST,
	type Plan,
	PlanIdSchema,
	serverTypeIn,
} from "./plans";

/**
 * Capacity (v5 B3, B5): live Hetzner stock per plan × location and the
 * operator capacity gauge against the Hetzner account limits.
 *
 *   GET    /api/plans/availability                -> PlanAvailabilityResponse       (public)
 *   GET    /api/admin/capacity                    -> CapacityGaugeDto               (operator)
 *
 * Checkout and create answer 409 `capacity_unavailable` (details:
 * {@link CapacityUnavailableDetails}) before any Polar call when the pair
 * is sold out or the account is at {@link CAPACITY_REFUSE_RATIO} of a limit.
 * A sold-out answer lists what to buy instead (`./sold-out`).
 */

// ---------------------------------------------------------------------------
// Hetzner GET /v1/server_types
// ---------------------------------------------------------------------------

const HetznerDeprecationSchema = z
	.looseObject({
		announced: z.string().optional(),
		unavailable_after: z.string().optional(),
	})
	.nullable()
	.optional();

/**
 * The subset of `GET /v1/server_types` availability reads (unknown fields
 * pass). The datacenter endpoints return 410 since 2026-10-01; stock is
 * `server_types[].locations[].available`.
 */
export const HetznerServerTypesResponseSchema = z.looseObject({
	server_types: z.array(
		z.looseObject({
			deprecation: HetznerDeprecationSchema,
			locations: z
				.array(
					z.looseObject({
						/** Absent on older API versions: treated as available. */
						available: z.boolean().optional(),
						deprecation: HetznerDeprecationSchema,
						name: z.string(),
					})
				)
				.default([]),
			name: z.string(),
		})
	),
});
export type HetznerServerTypesResponse = z.infer<
	typeof HetznerServerTypesResponseSchema
>;

/** Server-side cache lifetime of the server types response (B3). */
export const AVAILABILITY_CACHE_MS = 10 * 60_000;

function isPast(value: string | undefined, now: Date): boolean {
	if (!value) {
		return false;
	}
	const at = Date.parse(value);
	return Number.isFinite(at) && at <= now.getTime();
}

/**
 * Whether `type` can be created in `location` right now: listed under the
 * type with `available !== false`, and neither the type nor that
 * location's entry has an `unavailable_after` in the past.
 */
export function serverTypeInStock(
	response: HetznerServerTypesResponse,
	type: string,
	location: string,
	now: Date
): boolean {
	const entry = response.server_types.find(
		(candidate) => candidate.name === type
	);
	if (!entry || isPast(entry.deprecation?.unavailable_after, now)) {
		return false;
	}
	return entry.locations.some(
		(item) =>
			item.name === location &&
			item.available !== false &&
			!isPast(item.deprecation?.unavailable_after, now)
	);
}

/**
 * Map every plan to the locations where its server type there
 * (`serverTypeIn`, the US runs the first CPX generation) is in stock
 * ({@link serverTypeInStock}). Only the plan's own `locations` count.
 */
export function planAvailabilityFromServerTypes(
	response: HetznerServerTypesResponse,
	now: Date,
	plans: readonly Plan[] = PLAN_LIST
): Record<string, LocationId[]> {
	const result: Record<string, LocationId[]> = {};
	for (const plan of plans) {
		result[plan.id] = plan.locations.filter((location) =>
			serverTypeInStock(response, serverTypeIn(plan, location), location, now)
		);
	}
	return result;
}

/** `GET /api/plans/availability`. */
export const PlanAvailabilityResponseSchema = z.object({
	/** When Hetzner was last read; null for `source: "static"`. */
	checkedAt: z.string().nullable(),
	/**
	 * `{ [planId]: LocationId[] }`: where each plan's server type is in
	 * stock. Keys are plain strings so plans added later never break
	 * parsing; a plan missing from the map is unavailable everywhere.
	 */
	plans: z.record(z.string(), z.array(LocationIdSchema)),
	/**
	 * "live": read within {@link AVAILABILITY_CACHE_MS}; "cached": Hetzner
	 * unreachable, the last good read is served; "static": never read (no
	 * token or local driver), every plan location is reported.
	 */
	source: z.enum(["live", "cached", "static"]),
});
export type PlanAvailabilityResponse = z.infer<
	typeof PlanAvailabilityResponseSchema
>;

/** Whether an availability response lists a plan in a location. */
export function isPlanInStock(
	availability: Pick<PlanAvailabilityResponse, "plans">,
	planId: string,
	location: LocationId
): boolean {
	return availability.plans[planId]?.includes(location) ?? false;
}

/** One thing to buy instead of a sold-out plan (`./sold-out`). */
export const SoldOutAlternativeSchema = z.object({
	kind: z.enum(["same_plan_elsewhere", "next_plan_here"]),
	location: LocationIdSchema,
	planId: PlanIdSchema,
	/** The running hour there, in USD cents. */
	priceHourlyCents: z.number(),
	/** The flat monthly price there, in USD cents. */
	priceMonthlyCents: z.number().int(),
});
export type SoldOutAlternative = z.infer<typeof SoldOutAlternativeSchema>;

/** 409 `capacity_unavailable` details. */
export const CapacityUnavailableDetailsSchema = z.object({
	/**
	 * With `sold_out`: what to buy instead, best first (absent from older
	 * APIs and for `account_limit`).
	 */
	alternatives: z.array(SoldOutAlternativeSchema).optional(),
	location: LocationIdSchema,
	planId: PlanIdSchema,
	/**
	 * "sold_out": Hetzner has no stock of the type there; "account_limit":
	 * the platform's Hetzner account is at {@link CAPACITY_REFUSE_RATIO} of
	 * a limit (B5). Every region is open, so older APIs' "region_closed"
	 * is never sent.
	 */
	reason: z.enum(["sold_out", "account_limit"]),
});
export type CapacityUnavailableDetails = z.infer<
	typeof CapacityUnavailableDetailsSchema
>;

// ---------------------------------------------------------------------------
// Capacity gauge (v5 B5)
// ---------------------------------------------------------------------------

export const CapacityResourceSchema = z.enum([
	"servers",
	"primary_ips",
	"floating_ips",
	"volumes",
	"volume_gb",
	"firewalls",
]);
export type CapacityResource = z.infer<typeof CapacityResourceSchema>;

/** API env var holding each Hetzner account limit (unset = unknown). */
export const HETZNER_LIMIT_ENV: Record<CapacityResource, string> = {
	firewalls: "HETZNER_LIMIT_FIREWALLS",
	floating_ips: "HETZNER_LIMIT_FLOATING_IPS",
	primary_ips: "HETZNER_LIMIT_PRIMARY_IPS",
	servers: "HETZNER_LIMIT_SERVERS",
	volume_gb: "HETZNER_LIMIT_VOLUME_GB",
	volumes: "HETZNER_LIMIT_VOLUMES",
};

/**
 * Limits to request in the pre-launch ticket (B5). Hetzner counts them
 * across the whole account (every project), so the gauge adds the
 * platform project's usage to the customer project's.
 */
export const HETZNER_REQUESTED_LIMITS: Record<CapacityResource, number> = {
	firewalls: 20,
	floating_ips: 150,
	primary_ips: 200,
	servers: 100,
	volume_gb: 10_240,
	volumes: 150,
};

/** The gauge alerts operators at this share of a limit (runbook stage 6). */
export const CAPACITY_ALERT_RATIO = 0.8;
/** New creates are refused at this share of a limit (B5). */
export const CAPACITY_REFUSE_RATIO = 0.9;

export const CapacityLevelSchema = z.enum(["ok", "alert", "refuse", "unknown"]);
export type CapacityLevel = z.infer<typeof CapacityLevelSchema>;

/** Level of a usage against a limit (null/invalid limit = "unknown"). */
export function capacityLevel(
	used: number,
	limit: number | null | undefined
): CapacityLevel {
	if (typeof limit !== "number" || !(limit > 0)) {
		return "unknown";
	}
	const ratio = used / limit;
	if (ratio >= CAPACITY_REFUSE_RATIO) {
		return "refuse";
	}
	return ratio >= CAPACITY_ALERT_RATIO ? "alert" : "ok";
}

export const CapacityGaugeEntrySchema = z.object({
	level: CapacityLevelSchema,
	/** Null when `HETZNER_LIMIT_*` is unset. */
	limit: z.number().int().min(0).nullable(),
	/** used / limit; null without a limit. */
	ratio: z.number().min(0).nullable(),
	resource: CapacityResourceSchema,
	/** Counted in the customer project plus the platform project (when its token is set). */
	used: z.number().min(0),
});
export type CapacityGaugeEntry = z.infer<typeof CapacityGaugeEntrySchema>;

/**
 * Floating IPs routed to one live waker VM (v5 H5 sharding). Hetzner routes
 * at most 20 to one server; the control plane stops at `max` and spreads
 * hibernated servers over the zone's wakers (least loaded first).
 */
export const WakerLoadSchema = z.object({
	/** Servers whose Floating IP is routed to this waker. */
	assigned: z.number().int().min(0),
	location: LocationIdSchema,
	max: z.number().int().min(1),
	/** The id comes from the operator's `WAKER_SERVER_IDS`. */
	override: z.boolean(),
	/** Hetzner server id of the waker VM. */
	serverId: z.string(),
	zone: z.string(),
});
export type WakerLoad = z.infer<typeof WakerLoadSchema>;

/** `GET /api/admin/capacity` (operator). */
export const CapacityGaugeDtoSchema = z.object({
	checkedAt: z.string(),
	/** Some resource is at "refuse": new creates get `capacity_unavailable`. */
	refusingCreates: z.boolean(),
	resources: z.array(CapacityGaugeEntrySchema),
	/** Load per live waker (absent from older APIs and without wakers). */
	wakers: z.array(WakerLoadSchema).optional(),
});
export type CapacityGaugeDto = z.infer<typeof CapacityGaugeDtoSchema>;

/** Build a gauge entry from a count and an optional limit. */
export function capacityGaugeEntry(
	resource: CapacityResource,
	used: number,
	limit: number | null
): CapacityGaugeEntry {
	const valid = typeof limit === "number" && limit > 0;
	return {
		level: capacityLevel(used, limit),
		limit: valid ? limit : null,
		ratio: valid ? used / limit : null,
		resource,
		used,
	};
}

/**
 * Resources a new server adds (one VM with its primary IPv4 and Volume,
 * plus a Floating IP with the Static IP add-on). Shared firewalls (B4)
 * add none.
 */
export function capacityNeededForServer(input: {
	staticIp: boolean;
	volumeGb: number;
}): Partial<Record<CapacityResource, number>> {
	return {
		floating_ips: input.staticIp ? 1 : 0,
		primary_ips: 1,
		servers: 1,
		volume_gb: input.volumeGb,
		volumes: 1,
	};
}

/**
 * The first resource that would reach {@link CAPACITY_REFUSE_RATIO} if
 * `needed` were added, or null when the create may proceed. Resources
 * without a limit never refuse.
 */
export function capacityBlockingResource(
	gauge: Pick<CapacityGaugeDto, "resources">,
	needed: Partial<Record<CapacityResource, number>>
): CapacityResource | null {
	for (const entry of gauge.resources) {
		const add = needed[entry.resource] ?? 0;
		if (entry.limit === null || add <= 0) {
			continue;
		}
		if ((entry.used + add) / entry.limit >= CAPACITY_REFUSE_RATIO) {
			return entry.resource;
		}
	}
	return null;
}
