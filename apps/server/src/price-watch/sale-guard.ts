import { getPlan, type LocationId, type Plan } from "@alchemy/shared/plans";
import {
	currentSalePauses,
	isAddonPaused,
	isPlanPaused,
	SALE_PAUSED_CODE,
	type SalePauses,
	salePausedMessage,
} from "@alchemy/shared/sale-pauses";

import { ApiHttpError } from "../lib/errors";

/**
 * The price watch's sale pauses at the API: a paused plan (in a price
 * zone) or add-on cannot be bought, chosen as a plan change target or
 * switched on (409 `sale_paused`). Running servers and existing
 * subscriptions are never refused: callers check only new purchases.
 */

/** 409 `sale_paused` with what is paused. */
export function salePaused(
	name: string,
	details: { addonId: string } | { location: LocationId; planId: string }
): ApiHttpError {
	return new ApiHttpError(
		409,
		SALE_PAUSED_CODE,
		salePausedMessage(name),
		details
	);
}

/** Refuse a new purchase of `plan` in `location` while it is paused there. */
export function assertPlanOnSale(
	plan: Pick<Plan, "id" | "name">,
	location: LocationId,
	pauses: SalePauses = currentSalePauses()
): void {
	if (isPlanPaused(pauses, plan.id, location)) {
		throw salePaused(`The ${plan.name} plan`, {
			location,
			planId: plan.id,
		});
	}
}

/** Refuse switching on `addon` while it is paused. */
export function assertAddonOnSale(
	addon: { id: string; name: string },
	pauses: SalePauses = currentSalePauses()
): void {
	if (isAddonPaused(pauses, addon.id)) {
		throw salePaused(`The ${addon.name} add-on`, { addonId: addon.id });
	}
}

/**
 * Refuse a plan change into a plan paused in the server's price zone. A
 * change to the plan the server already has, or to an unknown or retired
 * plan, is left to the plan change rules.
 */
export function assertPlanChangeOnSale(
	server: { location: LocationId; planId: string },
	targetPlanId: string,
	pauses: SalePauses = currentSalePauses()
): void {
	const target = getPlan(targetPlanId);
	if (target?.sellable && target.id !== server.planId) {
		assertPlanOnSale(target, server.location, pauses);
	}
}
