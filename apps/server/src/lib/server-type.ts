import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import {
	extraMemoryServerType,
	serverTypeMemoryMb,
} from "@alchemy/infra/server-types";
import { planServerTypeIn } from "@alchemy/shared/hetzner-offers";
import { type LocationId, PLANS } from "@alchemy/shared/plans";

/** A Hetzner server type name (`cpx31`), as `GS_SERVER_TYPE` accepts it. */
export const SERVER_TYPE = /^[a-z]{2,4}\d{1,3}$/;

type TypedServer = Pick<GameServerFields, "planId"> &
	Partial<Pick<GameServerFields, "planAddons" | "serverTypeOverride">> & {
		location?: string | null;
	};

/**
 * The VM type a server's stack asks for (`GS_SERVER_TYPE`), or undefined
 * for the plan's own type: a capacity fallback wake's override (v5 B3)
 * wins, else the larger type that carries the server's extra memory.
 */
export function stackServerType(server: TypedServer): string | undefined {
	const override = server.serverTypeOverride ?? null;
	if (override && SERVER_TYPE.test(override)) {
		return override;
	}
	const plan = PLANS[server.planId];
	const extraGb = server.planAddons?.extraMemoryGb ?? 0;
	if (!(plan && server.location && extraGb > 0)) {
		return undefined;
	}
	return (
		extraMemoryServerType(plan, server.location as LocationId, extraGb) ??
		undefined
	);
}

/**
 * Extra memory the game gets on top of the plan's (MB): what the server
 * paid for, but never more than its VM type has beyond the plan's own
 * (a capacity fallback wake runs a type with only the plan's memory).
 */
export function deliveredExtraMemoryMb(server: TypedServer): number {
	const plan = PLANS[server.planId];
	const extraGb = server.planAddons?.extraMemoryGb ?? 0;
	if (!(plan && server.location && extraGb > 0)) {
		return 0;
	}
	const type =
		stackServerType(server) ??
		planServerTypeIn(plan, server.location as LocationId);
	const vmMemoryMb = serverTypeMemoryMb(type);
	if (vmMemoryMb === undefined) {
		return 0;
	}
	return Math.max(0, Math.min(extraGb * 1024, vmMemoryMb - plan.memoryMb));
}
