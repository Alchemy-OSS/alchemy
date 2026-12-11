/**
 * Plan add-on numbers for the docs, read from `@alchemy/shared/plan-addons`
 * (the same functions the API charges with), so a repricing shows up here
 * without hand edits.
 */
import { zoneLocation } from "@alchemy/shared/location-prices";
import { PRICE_ZONE_LIST } from "@alchemy/shared/locations";
import {
  EXTRA_MEMORY_STEP_GB,
  extraMemoryHourlyCentsPerGb,
  extraMemoryMaxGb,
  extraMemoryMonthlyCentsPerGb,
  extraServerMonthlyCents,
  MAX_EXTRA_SERVERS,
} from "@alchemy/shared/plan-addons";
import {
  formatCents,
  type Plan,
  SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

/** Prose values: `<PlanAddonFact name="extraMemoryMonthly" />`. */
export const PLAN_ADDON_FACTS = {
  extraMemoryHourly: `${Math.round(extraMemoryHourlyCentsPerGb() * 100) / 100}¢`,
  extraMemoryMonthly: formatCents(extraMemoryMonthlyCentsPerGb()),
  /** 1 GB added halfway through a month: half the monthly price, rounded like `proratedCents`. */
  extraMemoryHalfMonth: formatCents(
    Math.round(extraMemoryMonthlyCentsPerGb() / 2),
  ),
  extraMemoryStep: `${EXTRA_MEMORY_STEP_GB} GB`,
  maxExtraServers: String(MAX_EXTRA_SERVERS),
} as const;

export type PlanAddonFactName = keyof typeof PLAN_ADDON_FACTS;

export function isPlanAddonFact(name: string): name is PlanAddonFactName {
  return Object.hasOwn(PLAN_ADDON_FACTS, name);
}

/** The price zones, as table columns. */
export function planAddonZones(): { id: string; name: string }[] {
  return PRICE_ZONE_LIST.map((zone) => ({ id: zone.id, name: zone.name }));
}

export interface PlanAddonRow {
  /** Price of one extra server a month, per price zone (same order as the zones). */
  extraServer: string[];
  /** Most extra memory, e.g. "2 GB", "none" or "2 GB (Europe), 1 GB (United States)". */
  maxMemory: string;
  name: string;
}

function gbLabel(gb: number): string {
  return gb === 0 ? "none" : `${gb} GB`;
}

/** Most extra memory a plan takes, per zone when the zones differ. */
function maxMemoryLabel(plan: Plan): string {
  const perZone = PRICE_ZONE_LIST.map((zone) => ({
    gb: extraMemoryMaxGb(plan, zoneLocation(zone)),
    name: zone.name,
  }));
  const distinct = new Set(perZone.map((zone) => zone.gb));
  if (distinct.size === 1) {
    return gbLabel(perZone[0]?.gb ?? 0);
  }
  return perZone.map((zone) => `${gbLabel(zone.gb)} (${zone.name})`).join(", ");
}

/** One row per sellable plan: extra server price per zone and the memory cap. */
export function planAddonRows(): PlanAddonRow[] {
  return SELLABLE_PLAN_LIST.map((plan) => ({
    extraServer: PRICE_ZONE_LIST.map((zone) =>
      formatCents(extraServerMonthlyCents(plan, zoneLocation(zone))),
    ),
    maxMemory: maxMemoryLabel(plan),
    name: plan.name,
  }));
}
