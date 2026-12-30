import type { GameServerPlanAddons } from "@alchemy/db/models/game-server-plan-addons";
import {
	EXTRA_MEMORY_ADDON_ID,
	type PlanAddonId,
} from "@alchemy/shared/plan-addons";

/**
 * One add-on of the server's record. No units with a subscription recorded:
 * its payment failed, and the units come back once it is paid.
 */
export interface AddonRecord {
	periodEnd: Date | null;
	subscriptionId: string | null;
	units: number;
}

export function readRecord(
	addonId: PlanAddonId,
	stored: GameServerPlanAddons
): AddonRecord {
	return addonId === EXTRA_MEMORY_ADDON_ID
		? {
				periodEnd: stored.memoryPeriodEnd,
				subscriptionId: stored.memorySubscriptionId,
				units: stored.extraMemoryGb,
			}
		: {
				periodEnd: stored.serversPeriodEnd,
				subscriptionId: stored.serversSubscriptionId,
				units: stored.extraServers,
			};
}

export function recordPatch(
	addonId: PlanAddonId,
	record: AddonRecord
): Partial<GameServerPlanAddons> {
	if (addonId === EXTRA_MEMORY_ADDON_ID) {
		return {
			extraMemoryGb: record.units,
			memoryPeriodEnd: record.periodEnd,
			memorySubscriptionId: record.subscriptionId,
		};
	}
	return {
		extraServers: record.units,
		serversPeriodEnd: record.periodEnd,
		serversSubscriptionId: record.subscriptionId,
	};
}
