import { HETZNER_PLAN_VOLUME_GB } from "./hetzner-offers";
import { HETZNER_LOCATION_IDS } from "./locations";
import {
	isLegacyPlanId,
	type LegacyPlanId,
	PLANS,
	type Plan,
	type PlanId,
} from "./plans";

/**
 * Volume sizes before v5 B1 shrank them for new servers. A server whose
 * stored Volume size is unknown but whose Volume already exists must be
 * floored at its old size, or a deploy would shrink (replace) it.
 */
export const PRE_V5_VOLUME_GB: Record<LegacyPlanId, number> = {
	blaze: 100,
	ember: 40,
	inferno: 100,
	spark: 20,
	titan: 200,
};

/**
 * The storage a plan gets in a location, GB: in a Hetzner location the
 * smaller size of `HETZNER_PLAN_VOLUME_GB` where one is set, else the
 * plan's `volumeGb` (Azure regions, unknown locations).
 */
export function planVolumeGbIn(
	id: PlanId,
	location: string | null | undefined
): number {
	const hetzner = HETZNER_PLAN_VOLUME_GB[id];
	const inHetzner = (HETZNER_LOCATION_IDS as readonly string[]).includes(
		location ?? ""
	);
	return hetzner !== undefined && inHetzner ? hetzner : PLANS[id].volumeGb;
}

/** The plan with the storage it has in `location`; everything else as is. */
export function planWithVolumeIn(
	plan: Plan,
	location: string | null | undefined
): Plan {
	return { ...plan, volumeGb: planVolumeGbIn(plan.id, location) };
}

/**
 * The Volume size floor (`GS_VOLUME_GB` / `volumeGbFloor`) for a deploy:
 * never below the plan's size in the server's `location`
 * ({@link planVolumeGbIn}), never below what the Volume already has.
 * `storedVolumeGb` is the size the last deploy reported (null when never
 * reported); `volumeExists` is true once a Volume was ever created for
 * the server. Unknown size + existing Volume → the larger of the plan's
 * size and its pre-v5 size, so no existing Volume shrinks.
 */
export function volumeFloorGb(input: {
	location?: string | null;
	planId: PlanId;
	storedVolumeGb: number | null | undefined;
	volumeExists: boolean;
}): number {
	const planGb = planVolumeGbIn(input.planId, input.location);
	if (typeof input.storedVolumeGb === "number" && input.storedVolumeGb > 0) {
		return Math.max(planGb, input.storedVolumeGb);
	}
	if (!input.volumeExists) {
		return planGb;
	}
	const legacy = isLegacyPlanId(input.planId)
		? PRE_V5_VOLUME_GB[input.planId]
		: 0;
	return Math.max(planGb, legacy);
}
