import { AsyncLocalStorage } from "node:async_hooks";

import {
	CLIENT_CAPABILITIES,
	type ClientCapability,
	dtoForClient,
	type GameServerDto,
	parseClientCapabilities,
} from "@alchemy/shared/api";
import { isLegacyPlanId, isV9PlanId } from "@alchemy/shared/plans";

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
 * Plans a client may see in the catalog: older clients parse plan ids
 * strictly, so plans added in v5 (`plans-v5`) and v9 (`plans-v9`) are left
 * out for the clients that do not know them.
 */
export function plansForClient<T extends { id: string }>(
	plans: readonly T[],
	capabilities: ReadonlySet<ClientCapability>
): T[] {
	const v5 = capabilities.has("plans-v5");
	const v9 = capabilities.has("plans-v9");
	return plans.filter((plan) =>
		isV9PlanId(plan.id) ? v9 : v5 || isLegacyPlanId(plan.id)
	);
}
