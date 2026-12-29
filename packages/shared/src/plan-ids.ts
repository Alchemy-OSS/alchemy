import { z } from "zod";

import { PLANS_V9_ON_SALE } from "./plans-v9-switch";

/**
 * Plan ids and how older clients read them. Re-exported by `./plans`;
 * kept apart so `./locations` can tell flat-priced plans without importing
 * the plan table.
 */

/**
 * Plan ids understood by every client released before v5. Old native and
 * extension builds bundle this list and parse WS frames strictly, so a
 * plan id outside it must never reach them (see {@link legacyPlanId} and
 * `dtoForClient` in `@alchemy/shared/api`).
 */
export const LEGACY_PLAN_IDS = [
	"spark",
	"ember",
	"blaze",
	"inferno",
	"titan",
] as const;
export const LegacyPlanIdSchema = z.enum(LEGACY_PLAN_IDS);
export type LegacyPlanId = z.infer<typeof LegacyPlanIdSchema>;

/** v5 B1: `colossus` (cpx62 since 2026-11-28) is appended. */
export const V5_PLAN_IDS = [...LEGACY_PLAN_IDS, "colossus"] as const;
export type V5PlanId = (typeof V5_PLAN_IDS)[number];

/**
 * Plans v9 (issue #4): the always-on lineup on Hetzner Cloud CX in the EU
 * and OVH VPS everywhere (`./paid-hosts`), at one price in every region.
 * New ids, so the plans before them keep their prices, Polar products and
 * price book entries for the servers already on them. On sale only with
 * `PLANS_V9_ON_SALE` (`./plans-v9-switch`).
 */
export const V9_PLAN_IDS = [
	"small",
	"medium",
	"medium-plus",
	"large",
	"extra-large",
] as const;
export type V9PlanId = (typeof V9_PLAN_IDS)[number];

/** Every id this code knows. Never reorder or remove ids; new ones are appended. */
const EveryPlanIdSchema = z.enum([...V5_PLAN_IDS, ...V9_PLAN_IDS]);
export type PlanId = z.infer<typeof EveryPlanIdSchema>;

/**
 * The plan ids that exist: the v9 ids are unknown (refused, and absent from
 * the OpenAPI document) until those plans are on sale. The type always has
 * them, so code handles both states.
 */
export function planIdSchemaFor(v9OnSale: boolean): typeof EveryPlanIdSchema {
	return v9OnSale
		? EveryPlanIdSchema
		: (z.enum(V5_PLAN_IDS) as unknown as typeof EveryPlanIdSchema);
}

export const PlanIdSchema = planIdSchemaFor(PLANS_V9_ON_SALE);

/** The closest v5 plan of each v9 plan (same or nearest memory). */
const V5_EQUIVALENT: Record<V9PlanId, V5PlanId> = {
	"extra-large": "colossus",
	large: "blaze",
	medium: "ember",
	"medium-plus": "ember",
	small: "spark",
};

/**
 * The closest v5 plan id for a plan, for clients without the `plans-v9`
 * capability. v5 ids map to themselves.
 */
export function v5PlanId(id: PlanId): V5PlanId {
	return isV9PlanId(id) ? V5_EQUIVALENT[id] : id;
}

/**
 * The closest pre-v5 plan id for a plan, for clients without the
 * `plans-v5` capability (`colossus` → `titan`: both 32 GB). Legacy ids map
 * to themselves.
 */
export function legacyPlanId(id: PlanId): LegacyPlanId {
	const v5 = v5PlanId(id);
	return v5 === "colossus" ? "titan" : v5;
}

/** Whether a plan id is one pre-v5 clients understand. */
export function isLegacyPlanId(id: string): id is LegacyPlanId {
	return LegacyPlanIdSchema.safeParse(id).success;
}

/** Whether a plan id is one v5 clients (`plans-v5`) understand. */
export function isV5PlanId(id: string): id is V5PlanId {
	return (V5_PLAN_IDS as readonly string[]).includes(id);
}

/** Whether a plan id belongs to the v9 lineup. */
export function isV9PlanId(id: string): id is V9PlanId {
	return (V9_PLAN_IDS as readonly string[]).includes(id);
}

/**
 * Whether a plan (by id or Polar slug, which are the same for these
 * plans) has one price and one Polar product in every price zone instead
 * of a product per zone scaled by Hetzner's price there.
 */
export function isFlatPricePlan(idOrSlug: string): boolean {
	return isV9PlanId(idOrSlug);
}
