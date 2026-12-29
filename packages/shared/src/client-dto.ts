import type { ClientCapability, GameServerDto } from "./api";
import { accessWithoutMembers } from "./permissions";
import {
	hetznerAreaOf,
	isAzureLocation,
	type LocationId,
	legacyPlanId,
	type PlanId,
	v5PlanId,
} from "./plans";

/*
 * How `dtoForClient` (`api.ts`) shapes a server DTO for a client that
 * lacks a capability: each helper leaves the DTO alone when the client has
 * it, else maps the part older clients would fail to parse.
 */

/**
 * Whether a location id may reach a client with `capabilities`: clients
 * without `regions-azure` parse location ids strictly with the Hetzner
 * list, so catalog lists leave Azure regions out for them.
 */
export function locationVisibleToClient(
	location: LocationId,
	capabilities: ReadonlySet<ClientCapability>
): boolean {
	return capabilities.has("regions-azure") || !isAzureLocation(location);
}

export function locationForClient(
	dto: GameServerDto,
	capabilities: ReadonlySet<ClientCapability>
): GameServerDto {
	return locationVisibleToClient(dto.location, capabilities)
		? dto
		: { ...dto, location: hetznerAreaOf(dto.location) };
}

/**
 * Without `members-admin`, the `members` permission is left out of
 * `access.permissions`: older clients parse permissions with a strict enum
 * and would drop the whole DTO. They only lose the Members card.
 */
export function membersForClient(
	dto: GameServerDto,
	capabilities: ReadonlySet<ClientCapability>
): GameServerDto {
	if (capabilities.has("members-admin") || !dto.access) {
		return dto;
	}
	const access = accessWithoutMembers(dto.access);
	return access === dto.access ? dto : { ...dto, access };
}

/** The closest plan id a client with `capabilities` parses. */
export function planIdForClient(
	id: PlanId,
	capabilities: ReadonlySet<ClientCapability>
): PlanId {
	if (!capabilities.has("plans-v5")) {
		return legacyPlanId(id);
	}
	return capabilities.has("plans-v9") ? id : v5PlanId(id);
}

export function planIdsForClient(
	dto: GameServerDto,
	capabilities: ReadonlySet<ClientCapability>
): GameServerDto {
	const planId = planIdForClient(dto.planId, capabilities);
	const pendingPlanId =
		dto.pendingPlanId === null || dto.pendingPlanId === undefined
			? dto.pendingPlanId
			: planIdForClient(dto.pendingPlanId, capabilities);
	if (planId === dto.planId && pendingPlanId === dto.pendingPlanId) {
		return dto;
	}
	return { ...dto, pendingPlanId, planId };
}
