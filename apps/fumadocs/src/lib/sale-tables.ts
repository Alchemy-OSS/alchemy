/**
 * What the hosted platform sells today, for the docs tables: the plans with
 * their monthly price per region, and the open locations. Pure functions
 * over the open locations and prices of the live catalog (`live-catalog.ts`).
 */
import {
  countryCodeFromEmoji,
  countryFlagDataUrl,
} from "@alchemy/shared/flags";
import { planPricesIn } from "@alchemy/shared/location-prices";
import {
  LOCATION_LIST,
  PRICE_ZONE_LIST,
  type PriceZone,
} from "@alchemy/shared/locations";
import {
  formatCents,
  type LocationId,
  planAvailableIn,
  SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import { bookPlanPrices, type PriceBook } from "@alchemy/shared/price-book";

import { formatMemoryGb } from "./catalog";

/**
 * A price zone as the main site names it. The "sin" zone spans Asia and
 * Australia; its shared name stays "Singapore" because Polar's products are
 * named after it.
 */
export function shownZoneName(zone: Pick<PriceZone, "id" | "name">): string {
  return zone.id === "sin" ? "Asia-Pacific" : zone.name;
}

/** A plan as customers buy it: memory, storage and its price in each region. */
export interface PlanPriceRow {
  id: string;
  memory: string;
  name: string;
  /** Monthly price per entry of {@link PlanPriceTable.zones}, in order. */
  prices: string[];
  storage: string;
}

export interface PlanPriceTable {
  rows: PlanPriceRow[];
  /** Names of the price regions with an open location, Europe first. */
  zones: string[];
}

/**
 * The plans on sale in the open locations with today's monthly price in each
 * price region. A plan no open location sells is left out.
 */
export function planPriceTable(
  open: readonly LocationId[],
  book?: PriceBook,
): PlanPriceTable {
  const zones = PRICE_ZONE_LIST.map((zone) => ({
    name: shownZoneName(zone),
    open: zone.locations.filter((location) => open.includes(location)),
  })).filter((zone) => zone.open.length > 0);
  const rows = SELLABLE_PLAN_LIST.filter((plan) =>
    open.some((location) => planAvailableIn(plan, location)),
  ).map((plan) => {
    const priced = book ? { ...plan, ...bookPlanPrices(book, plan.id) } : plan;
    return {
      id: plan.id,
      memory: formatMemoryGb(plan.memoryMb),
      name: plan.name,
      prices: zones.map((zone) => {
        const location = zone.open.find((id) => planAvailableIn(plan, id));
        return location
          ? formatCents(planPricesIn(priced, location).priceMonthlyCents)
          : "not sold here";
      }),
      storage: `${plan.volumeGb} GB`,
    };
  });
  return { rows, zones: zones.map((zone) => zone.name) };
}

export interface LocationRow {
  city: string;
  code: LocationId;
  country: string;
  /** The country flag as a data: URL (Windows draws emoji flags as letters). */
  flagSrc: string | null;
  /** The price region the location is billed in ("Asia-Pacific"). */
  zone: string;
}

/** The open regions, grouped by price region (Europe first). */
export function locationRows(open: readonly LocationId[]): LocationRow[] {
  return PRICE_ZONE_LIST.flatMap((zone) =>
    LOCATION_LIST.filter(
      (location) =>
        open.includes(location.id) && zone.locations.includes(location.id),
    ).map((location) => {
      const country = countryCodeFromEmoji(location.flag);
      return {
        city: location.city,
        code: location.id,
        country: location.country,
        flagSrc: country ? countryFlagDataUrl(country) : null,
        zone: shownZoneName(zone),
      };
    }),
  );
}
