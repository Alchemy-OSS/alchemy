import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { planStorageCentsPerGb } from "@alchemy/shared/addon-prices";
import { azurePlanSize } from "@alchemy/shared/azure-sizes";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import { isAzureLocation } from "@alchemy/shared/locations";
import { PLAN_STORAGE_PRODUCT_SLUG } from "@alchemy/shared/plan-storage";
import { getPlan } from "@alchemy/shared/plans";
import { isReleased } from "@alchemy/shared/release";

import { outsideBilling } from "../lib/adopted";

/** What decides whether the platform sells extra storage at all. */
export interface PlanStorageOfferConfig {
	billingMode: BillingMode;
	/** `POLAR_PRODUCTS`: product id by slug. */
	polarProducts: Readonly<Record<string, string>>;
}

/**
 * Whether extra storage is sold (#82): released, priced, monthly billing on
 * and its Polar product mapped. Any one missing means nothing is sold.
 */
export function planStorageOffered(config: PlanStorageOfferConfig): boolean {
	return (
		isReleased("plan-storage") &&
		planStorageCentsPerGb() !== null &&
		config.billingMode === "subscription" &&
		Boolean(config.polarProducts[PLAN_STORAGE_PRODUCT_SLUG])
	);
}

type HostedServer = Pick<
	GameServerDoc,
	| "adopted"
	| "capacityTier"
	| "complimentary"
	| "host"
	| "location"
	| "partner"
	| "planId"
>;

/**
 * Whether the platform can grow this server's disk on its owner's bill: a
 * customer server on the platform's own Azure account. Never an adopted,
 * complimentary or partner-sold server, one on a paid host (its disk comes
 * with the host's plan) or a Value server (its machine is moved around).
 */
export function planStorageGrowable(
	provisionerDriver: string,
	server: HostedServer
): boolean {
	const plan = getPlan(server.planId);
	return Boolean(
		provisionerDriver === "azure" &&
			plan &&
			azurePlanSize(plan) &&
			isAzureLocation(server.location) &&
			!outsideBilling(server) &&
			!server.partner &&
			!server.host &&
			server.capacityTier !== "value"
	);
}
