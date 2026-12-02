import { AsyncLocalStorage } from "node:async_hooks";

import {
	CLIENT_CAPABILITIES,
	type ClientCapability,
	dtoForClient,
	type GameServerDto,
	parseClientCapabilities,
} from "@alchemy/shared/api";
import type { PlanAvailabilityResponse } from "@alchemy/shared/availability";
import { isOvhLocation } from "@alchemy/shared/ovh";
import { isLegacyPlanId } from "@alchemy/shared/plans";

/**
 * v5 client gating: what the calling client understands
 * (`X-Alchemy-Client-Capabilities` on REST, `?caps=` on WebSockets).
 * Code running outside a request (loops, the bus) sees every capability,
 * so internal DTOs are never down-mapped.
 */
const storage = new AsyncLocalStorage<ReadonlySet<ClientCapability>>();

/** Every capability: the view of internal code and current clients. */
export const ALL_CLIENT_CAPABILITIES: ReadonlySet<ClientCapability> = new Set(
	CLIENT_CAPABILITIES
);

/** Run `fn` as a request from a client with `capabilities`. */
export function runWithClientCapabilities<T>(
	capabilities: ReadonlySet<ClientCapability>,
	fn: () => T
): T {
	return storage.run(capabilities, fn);
}

/** The current request's capabilities (all of them outside a request). */
export function currentClientCapabilities(): ReadonlySet<ClientCapability> {
	return storage.getStore() ?? ALL_CLIENT_CAPABILITIES;
}

/** Parse a header / query value (absent = a pre-v5 client: none). */
export function clientCapabilitiesFrom(
	raw: string | null | undefined
): ReadonlySet<ClientCapability> {
	return parseClientCapabilities(raw);
}

/** A server DTO as the current request's client can parse it. */
export function dtoForCurrentClient(dto: GameServerDto): GameServerDto {
	return dtoForClient(dto, currentClientCapabilities());
}

/**
 * Plans a client may see in the catalog: pre-v5 clients parse plan ids
 * strictly, so plans added in v5 are left out for them.
 */
export function plansForClient<T extends { id: string }>(
	plans: readonly T[],
	capabilities: ReadonlySet<ClientCapability>
): T[] {
	return capabilities.has("plans-v5")
		? [...plans]
		: plans.filter((plan) => isLegacyPlanId(plan.id));
}

/**
 * v8: locations a client may see. Clients without `locations-ovh` parse
 * location ids strictly, so OVH regions are left out for them.
 */
export function locationsForClient<T extends string | { id: string }>(
	locations: readonly T[],
	capabilities: ReadonlySet<ClientCapability>
): T[] {
	if (capabilities.has("locations-ovh")) {
		return [...locations];
	}
	return locations.filter(
		(location) => !isOvhLocation(typeof location === "string" ? location : location.id)
	);
}

/** v8: a plan stock answer without OVH regions for clients that cannot parse them. */
export function availabilityForClient(
	response: PlanAvailabilityResponse,
	capabilities: ReadonlySet<ClientCapability>
): PlanAvailabilityResponse {
	if (capabilities.has("locations-ovh")) {
		return response;
	}
	return {
		...response,
		...(response.openLocations
			? { openLocations: locationsForClient(response.openLocations, capabilities) }
			: {}),
		plans: Object.fromEntries(
			Object.entries(response.plans).map(([planId, locations]) => [
				planId,
				locationsForClient(locations, capabilities),
			])
		),
	};
}
