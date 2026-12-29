import { z } from "zod";

import { GameIdSchema } from "./games";
import { planServerTypeIn } from "./hetzner-offers";
import {
	isAzureLocation,
	isFlatPricePlan,
	type LocationId,
	LocationIdSchema,
	PLAN_LIST,
	type Plan,
	PlanIdSchema,
} from "./plans";
import { TurnstileTokenSchema } from "./turnstile";

/**
 * Capacity (v5 B3, B5): live Hetzner stock per plan × location, the
 * waitlist for plans sold out in an open region, and the operator
 * capacity gauge against the Hetzner account limits.
 *
 *   GET    /api/plans/availability                -> PlanAvailabilityResponse       (public)
 *   POST   /api/waitlist   JoinWaitlistInput      -> JoinWaitlistResponse           (public; Turnstile when configured)
 *   GET    /api/admin/waitlist                    -> WaitlistResponse               (operator)
 *   GET    /api/admin/capacity                    -> CapacityGaugeDto               (operator)
 *
 * Checkout and create answer 409 `capacity_unavailable` (details:
 * {@link CapacityUnavailableDetails}) before any Polar call when the pair
 * is sold out or the account is at {@link CAPACITY_REFUSE_RATIO} of a limit.
 * A sold-out answer lists what is in stock instead (`./sold-out`).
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
			/** CPU architecture ("x86", "arm"); the golden image builder needs x86. */
			architecture: z.string().optional(),
			deprecation: HetznerDeprecationSchema,
			/** Local disk in GB (the golden image builder takes the smallest). */
			disk: z.number().optional(),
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
 * Map every plan to the locations where its server type for that location
 * (`planServerTypeIn`) can be created
 * right now: listed under the type with `available !== false`, and
 * neither the type nor that location's entry has an `unavailable_after`
 * in the past. Only the plan's own `locations` are considered. Plans whose
 * type is missing from the response map to `[]`. Azure regions (no
 * Hetzner stock to read) are always listed, and so are the v9 plans (the
 * API asks their paid hosts when one is sold).
 */
export function planAvailabilityFromServerTypes(
	response: HetznerServerTypesResponse,
	now: Date,
	plans: readonly Plan[] = PLAN_LIST
): Record<string, LocationId[]> {
	const result: Record<string, LocationId[]> = {};
	for (const plan of plans) {
		// The server type differs per location (the US runs older CPX types).
		result[plan.id] = plan.locations.filter((location) => {
			// Azure regions have no Hetzner stock; they are open per `AZURE_REGIONS`.
			if (isAzureLocation(location) || isFlatPricePlan(plan.id)) {
				return true;
			}
			const type = response.server_types.find(
				(candidate) => candidate.name === planServerTypeIn(plan, location)
			);
			return (
				type !== undefined &&
				!isPast(type.deprecation?.unavailable_after, now) &&
				type.locations.some(
					(entry) =>
						entry.name === location &&
						entry.available !== false &&
						!isPast(entry.deprecation?.unavailable_after, now)
				)
			);
		});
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
	/**
	 * "same_plan_elsewhere": the same plan in the nearest open region with
	 * stock; "next_plan_here": the next bigger plan in the same region.
	 */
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
	 * With "sold_out": what is in stock instead, best first (absent from
	 * older APIs and for the other reasons).
	 */
	alternatives: z.array(SoldOutAlternativeSchema).optional(),
	location: LocationIdSchema,
	planId: PlanIdSchema,
	/**
	 * "sold_out": Hetzner has no stock of the type there (offer the
	 * waitlist); "account_limit": the platform's Hetzner account is at
	 * {@link CAPACITY_REFUSE_RATIO} of a limit (B5); "region_closed": the
	 * location is not one of the open regions (`isLocationOpen`);
	 * "value_sold_out" (issue #99): the plan's Value capacity is not in
	 * stock there right now (the Performance plan may be).
	 */
	reason: z.enum([
		"sold_out",
		"account_limit",
		"region_closed",
		"value_sold_out",
	]),
});
export type CapacityUnavailableDetails = z.infer<
	typeof CapacityUnavailableDetailsSchema
>;

// ---------------------------------------------------------------------------
// Waitlist (v5 B3): a plan sold out in an open region
// ---------------------------------------------------------------------------

/**
 * Reasons stored on waitlist entries. "region_coming_soon" belongs to
 * entries written before only Europe was offered (7 Dec 2026); new entries
 * are "sold_out" or "signups_paused" ({@link JoinWaitlistInputSchema}).
 */
export const WaitlistReasonSchema = z.enum([
	"region_coming_soon",
	"signups_paused",
	"sold_out",
]);
export type WaitlistReason = z.infer<typeof WaitlistReasonSchema>;

/**
 * `POST /api/waitlist` (public; one entry per email × location × plan):
 * the plan is sold out in an open region ("sold_out"), or sign-ups are
 * paused (`SIGNUPS_PAUSED`) and the person wants to hear when they open
 * ("signups_paused", no plan).
 */
export const JoinWaitlistInputSchema = z.object({
	email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
	gameId: GameIdSchema.optional(),
	location: LocationIdSchema,
	/** The sold-out plan (required for "sold_out", absent for "signups_paused"; checked by the API). */
	planId: PlanIdSchema.optional(),
	reason: z.enum(["sold_out", "signups_paused"]),
	/** Required when Turnstile is configured. */
	turnstileToken: TurnstileTokenSchema.optional(),
});
export type JoinWaitlistInput = z.infer<typeof JoinWaitlistInputSchema>;

/**
 * Always `{ ok: true }` for a valid body, whether or not the email was
 * already listed (no enumeration).
 */
export const JoinWaitlistResponseSchema = z.object({ ok: z.literal(true) });
export type JoinWaitlistResponse = z.infer<typeof JoinWaitlistResponseSchema>;

export const WaitlistEntryDtoSchema = z.object({
	createdAt: z.string(),
	email: z.string(),
	gameId: GameIdSchema.nullable(),
	id: z.string(),
	location: LocationIdSchema,
	/** Set once the entry was told the plan/region opened. */
	notifiedAt: z.string().nullable(),
	planId: PlanIdSchema.nullable(),
	reason: WaitlistReasonSchema,
});
export type WaitlistEntryDto = z.infer<typeof WaitlistEntryDtoSchema>;

/** `GET /api/admin/waitlist` (operator). */
export const WaitlistResponseSchema = z.object({
	counts: z.array(
		z.object({
			count: z.number().int().min(0),
			location: LocationIdSchema,
			planId: PlanIdSchema.nullable(),
		})
	),
	entries: z.array(WaitlistEntryDtoSchema),
});
export type WaitlistResponse = z.infer<typeof WaitlistResponseSchema>;

/** Waitlist entries are deleted this many days after they were notified. */
export const WAITLIST_RETENTION_DAYS = 90;

/**
 * Unnotified waitlist entries not renewed (joining again refreshes them)
 * for this many days are deleted.
 */
export const WAITLIST_MAX_AGE_DAYS = 365;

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
	firewalls: 50,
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
