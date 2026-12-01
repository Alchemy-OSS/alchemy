import type { UsageRecordFields } from "@alchemy/db/models/usage-record.model";
import {
	LocationIdSchema,
	type PriceZoneId,
	priceZoneOf,
} from "@alchemy/shared/plans";

/**
 * Usage billing per price zone: every bucket is keyed by the zone of the
 * server's location (a server never changes location, so a bucket never
 * mixes prices), and every `gameserver.runtime` event carries it as
 * `metadata.zone`; Polar has one meter per plan, state and zone
 * (`planUsageMeters`).
 */

/** The price zone of a server's location; undefined for an unknown location. */
export function zoneOfLocation(location: string): PriceZoneId | undefined {
	const parsed = LocationIdSchema.safeParse(location);
	return parsed.success ? priceZoneOf(parsed.data).id : undefined;
}

type ScopedRecord = Pick<
	UsageRecordFields,
	"periodStart" | "planId" | "planScopedIds" | "zone"
> & { serverId: { toString: () => string } };

/**
 * The zone a bucket is billed in. Buckets written before zones have none:
 * only Europe sold then, so they are Europe.
 */
export function bucketZone(record: Pick<ScopedRecord, "zone">): PriceZoneId {
	return record.zone ?? "eu";
}

/**
 * The deterministic part of a bucket's event ids: server and hour, plus
 * the plan for plan-keyed buckets and the zone for zone-keyed ones. Older
 * buckets keep their format, so resends of their events still dedupe.
 */
export function usageEventScope(record: ScopedRecord): string {
	const base = `${record.serverId.toString()}:${record.periodStart.toISOString()}`;
	const plan = record.planScopedIds ? `:${record.planId ?? ""}` : "";
	return `${base}${plan}${record.zone ? `:${record.zone}` : ""}`;
}
