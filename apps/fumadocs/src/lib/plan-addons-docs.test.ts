/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { zoneLocation } from "@alchemy/shared/location-prices";
import { PRICE_ZONE_LIST } from "@alchemy/shared/locations";
import {
  extraMemoryMaxGb,
  extraServerMonthlyCents,
  MAX_EXTRA_SERVERS,
} from "@alchemy/shared/plan-addons";
import {
  formatCents,
  PLANS,
  SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";

import {
  isPlanAddonFact,
  PLAN_ADDON_FACTS,
  planAddonRows,
  planAddonZones,
} from "./plan-addons-docs";

describe("plan add-on facts", () => {
  test("come from the price table", () => {
    expect(PLAN_ADDON_FACTS.extraMemoryMonthly).toBe("$5.49");
    expect(PLAN_ADDON_FACTS.extraMemoryHalfMonth).toBe("$2.75");
    expect(PLAN_ADDON_FACTS.extraMemoryStep).toBe("1 GB");
    expect(PLAN_ADDON_FACTS.maxExtraServers).toBe(String(MAX_EXTRA_SERVERS));
    expect(PLAN_ADDON_FACTS.extraMemoryHourly).toBe("0.75¢");
  });

  test("unknown names are not facts", () => {
    expect(isPlanAddonFact("extraMemoryMonthly")).toBe(true);
    expect(isPlanAddonFact("toString")).toBe(false);
  });
});

describe("plan add-on table", () => {
  test("one row per sellable plan, one price per zone", () => {
    const rows = planAddonRows();
    expect(rows.map((row) => row.name)).toEqual(
      SELLABLE_PLAN_LIST.map((plan) => plan.name),
    );
    expect(planAddonZones().map((zone) => zone.id)).toEqual(
      PRICE_ZONE_LIST.map((zone) => zone.id),
    );
    const spark = rows.find((row) => row.name === PLANS.spark.name);
    expect(spark?.extraServer).toEqual(
      PRICE_ZONE_LIST.map((zone) =>
        formatCents(extraServerMonthlyCents(PLANS.spark, zoneLocation(zone))),
      ),
    );
  });

  test("the largest plan takes no extra memory", () => {
    const largest = SELLABLE_PLAN_LIST.at(-1);
    if (!largest) {
      throw new Error("no sellable plan");
    }
    expect(
      PRICE_ZONE_LIST.every(
        (zone) => extraMemoryMaxGb(largest, zoneLocation(zone)) === 0,
      ),
    ).toBe(true);
    expect(planAddonRows().at(-1)?.maxMemory).toBe("none");
  });
});
