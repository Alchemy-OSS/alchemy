import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	type LocationId,
	type PriceZoneId,
	priceZoneOf,
	type UsageMeterState,
} from "@alchemy/shared/plans";

import { createLogger } from "../lib/logger";

const log = createLogger("billing.usage-zones");

/** Polar event of metered usage minutes (metadata { serverId, planId, minutes, state }). */
export const USAGE_EVENT_NAME = "gameserver.runtime";

/**
 * Usage billing per price zone. Only running minutes cost more outside
 * Europe (Hetzner's price ratio, `planPricesIn`); asleep and add-on
 * minutes cost the same everywhere. So the running minutes of a server
 * outside Europe are reported under the zone's own event
 * (`gameserver.runtime.us`, `gameserver.runtime.sin`), which only that
 * zone's meter counts (`meter:<plan>:running:<zone>`, priced at the
 * zone's hourly price). Everything else keeps `gameserver.runtime` and the
 * Europe meters Polar already has; those filter on the event name, so they
 * never count another zone's running minutes.
 */
export function usageEventName(
	state: UsageMeterState,
	zone: PriceZoneId
): string {
	return state === "running" && zone !== "eu"
		? `${USAGE_EVENT_NAME}.${zone}`
		: USAGE_EVENT_NAME;
}

/**
 * The location of each server behind a set of usage buckets, by server id.
 * A deleted server keeps its document (status `deleted`), so its last
 * buckets still find it.
 */
export async function serverLocations(
	serverIds: Iterable<{ toString: () => string }>
): Promise<Map<string, LocationId>> {
	const ids = [...new Set([...serverIds].map((id) => id.toString()))];
	if (ids.length === 0) {
		return new Map();
	}
	const servers = await GameServer.find({ _id: { $in: ids } })
		.select({ _id: 1, location: 1 })
		.lean()
		.exec();
	return new Map(
		servers.map((server) => [server._id.toString(), server.location])
	);
}

/**
 * The price zone of a bucket's server. A server whose document is gone (an
 * account purge) is billed at the Europe base price, logged: every server
 * created before the other zones opened ran in Europe.
 */
export function bucketZone(
	locations: ReadonlyMap<string, LocationId>,
	serverId: { toString: () => string }
): PriceZoneId {
	const location = locations.get(serverId.toString());
	if (!location) {
		log.warn("usage bucket of an unknown server billed at the Europe price", {
			serverId: serverId.toString(),
		});
		return "eu";
	}
	return priceZoneOf(location).id;
}
