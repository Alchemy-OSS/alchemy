import { PRICE_ZONE_LIST, type PriceZoneId } from "./locations";
import { V9_PLAN_IDS, type V9PlanId } from "./plan-ids";
import { V9_PLAN_OFFERS, V9_PLANS } from "./plans-v9";
import { capMargin, capPriceFor } from "./sale-fees";

/**
 * The sale floor of the v9 plans (issue #4). They run on Hetzner
 * Cloud CX or OVH VPS (`./paid-hosts`), not the Hetzner CPX types the
 * price watch costs (`./economics`), so they have their own gate: every
 * price clears `capPriceFor` (`./sale-fees`: cost × 1.02 + $0.50 over
 * 1 − fees − margin) at {@link MIN_FLAT_PLAN_MARGIN} on the dearest
 * machine the plan can be placed on, in every price zone it is sold.
 */

/** USD per EUR for host bills: the ECB rate plus a small buffer. */
export const HOST_USD_PER_EUR = 1.1;

/**
 * Least margin after worst-case fees a v9 plan keeps, on the dearest
 * machine it can be placed on.
 */
export const MIN_FLAT_PLAN_MARGIN = 0.15;

/**
 * Backups and storage on top of the machine, per month in cents: offsite
 * backup slots grow with the plan.
 */
export const FLAT_PLAN_EXTRAS_CENTS: Record<V9PlanId, number> = {
	"extra-large": 300,
	large: 300,
	medium: 100,
	"medium-plus": 200,
	small: 100,
};

export interface FlatPlanFloor {
	/** Monthly cost on the dearest machine of the plan, cents. */
	costCents: number;
	/** `capMargin` of the price against that cost. */
	margin: number;
	/** Lowest price that keeps {@link MIN_FLAT_PLAN_MARGIN}, cents. */
	minimumPriceCents: number;
	planId: V9PlanId;
	priceCents: number;
	/** Machine of the dearest zone (`cx33`, `vps-2027-model2`, ...). */
	serverType: string;
	zone: PriceZoneId;
}

/** The plan's monthly cost in a zone: machine at {@link HOST_USD_PER_EUR} plus extras. */
export function flatPlanCostCents(id: V9PlanId, zone: PriceZoneId): number {
	return (
		V9_PLAN_OFFERS[id][zone].monthlyEur * HOST_USD_PER_EUR * 100 +
		FLAT_PLAN_EXTRAS_CENTS[id]
	);
}

/** The floor of a v9 plan at its dearest zone. */
export function flatPlanFloor(id: V9PlanId): FlatPlanFloor {
	const plan = V9_PLANS[id];
	const zone = PRICE_ZONE_LIST.filter((candidate) =>
		candidate.locations.some((location) => plan.locations.includes(location))
	)
		.map((candidate) => candidate.id)
		.reduce((a, b) =>
			flatPlanCostCents(id, b) > flatPlanCostCents(id, a) ? b : a
		);
	const costCents = flatPlanCostCents(id, zone);
	const priceCents = plan.priceMonthlyCents;
	return {
		costCents,
		margin: capMargin(priceCents, costCents),
		minimumPriceCents: Math.ceil(capPriceFor(costCents, MIN_FLAT_PLAN_MARGIN)),
		planId: id,
		priceCents,
		serverType: V9_PLAN_OFFERS[id][zone].serverType,
		zone,
	};
}

/** Every v9 plan's floor, in lineup order. */
export function flatPlanFloors(): FlatPlanFloor[] {
	return V9_PLAN_IDS.map(flatPlanFloor);
}

/** The v9 plans priced under their floor (empty when every price clears it). */
export function flatPlanViolations(
	minimum: number = MIN_FLAT_PLAN_MARGIN
): FlatPlanFloor[] {
	return flatPlanFloors().filter((floor) => !(floor.margin >= minimum));
}
