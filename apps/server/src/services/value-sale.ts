import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import { LOCATIONS, type LocationId } from "@alchemy/shared/plans";
import {
	type CapacityTier,
	valueOfferIn,
	valueSoldWith,
} from "@alchemy/shared/value-tier";

import type { BillingService } from "../billing/service";
import { badRequest } from "../lib/errors";
import { capacityUnavailable } from "./server-rules";
import type { ValueCapacity } from "./value-capacity";

export interface ValueSaleDeps {
	billing: Pick<BillingService, "mode" | "productIdForServer">;
	valueCapacity?: Pick<ValueCapacity, "spotSizeFor"> | null;
}

/**
 * Issue #99: the fields of a new server bought as Value
 * (`capacityTier: "value"`), checked before any Polar call. The plan has a
 * Value offer in the location, the platform sells Value (subscription
 * billing, Azure servers) and has its Polar product, and Spot capacity of
 * the offer is in stock there right now (`ValueCapacity.spotSizeFor`):
 * otherwise 400, or 409 `capacity_unavailable` with `value_sold_out` when
 * only the stock is missing (the Performance plan is still for sale). A
 * request without `capacityTier: "value"` gets no fields (Performance).
 */
export async function valueServerFields(
	deps: ValueSaleDeps,
	input: {
		capacityTier?: CapacityTier | undefined;
		location: LocationId;
		planId: string;
		trial?: boolean | undefined;
	}
): Promise<Pick<GameServerFields, "capacityTier" | "valueCapacity">> {
	if (input.capacityTier !== "value") {
		return {};
	}
	const { city } = LOCATIONS[input.location];
	const offer = valueOfferIn(input.planId, input.location);
	if (input.trial || !offer || !valueSoldWith(deps.billing.mode)) {
		throw badRequest(`Value is not offered for this plan in ${city}`);
	}
	const value = deps.valueCapacity;
	const product = deps.billing.productIdForServer({
		capacityTier: "value",
		location: input.location,
		planId: offer.planId,
	});
	if (!(value && product)) {
		throw badRequest("Value is not available for purchase right now");
	}
	const size = await value.spotSizeFor(offer, input.location);
	if (!size) {
		throw capacityUnavailable({
			location: input.location,
			planId: offer.planId,
			reason: "value_sold_out",
		});
	}
	return {
		capacityTier: "value",
		valueCapacity: {
			evictedAt: null,
			evictions: 0,
			size,
			source: "azure-spot",
		},
	};
}
