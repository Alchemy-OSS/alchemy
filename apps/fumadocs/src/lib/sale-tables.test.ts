/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { LocationId } from "@alchemy/shared/plans";
import { SEED_PRICE_BOOK } from "@alchemy/shared/price-book";

import { readLiveCatalog } from "./live-catalog";
import { locationRows, planPriceTable } from "./sale-tables";

const AZURE: LocationId[] = [
  "eastasia",
  "australiaeast",
  "swedencentral",
  "eastus",
];

describe("plan prices", () => {
  test("one monthly price per region that has an open location", () => {
    const table = planPriceTable(AZURE);
    expect(table.zones).toEqual(["Europe", "United States", "Asia-Pacific"]);
    expect(table.rows[0]).toEqual({
      id: "spark",
      memory: "4 GB",
      name: "Small",
      prices: ["$23.99", "$46.99", "$38.99"],
      storage: "15 GB",
    });
  });

  test("a plan no open location sells is left out", () => {
    const ids = planPriceTable(AZURE).rows.map((row) => row.id);
    expect(ids).toEqual(["spark", "ember", "blaze"]);
    const hetzner = planPriceTable(["hel1"]);
    expect(hetzner.zones).toEqual(["Europe"]);
    expect(hetzner.rows.map((row) => row.id)).toContain("colossus");
  });

  test("the published price book wins over the prices of the build", () => {
    const book = structuredClone(SEED_PRICE_BOOK);
    const spark = book.plans.spark;
    if (!spark) {
      throw new Error("the seed price book has no Small plan");
    }
    spark.priceMonthlyCents = 1999;
    const [row] = planPriceTable(["swedencentral"], book).rows;
    expect(row?.prices).toEqual(["$19.99"]);
  });
});

describe("open locations", () => {
  test("only the open ones are listed, Europe first, in the site's words", () => {
    const rows = locationRows(AZURE);
    expect(rows.map((row) => row.code)).toEqual([
      "swedencentral",
      "eastus",
      "eastasia",
      "australiaeast",
    ]);
    expect(rows.at(-1)).toMatchObject({
      city: "Sydney",
      country: "Australia",
      zone: "Asia-Pacific",
    });
    expect(rows.every((row) => row.flagSrc?.startsWith("data:"))).toBe(true);
  });

  test("a catalog answer without open locations counts as no answer", () => {
    expect(readLiveCatalog({})).toBeNull();
    expect(readLiveCatalog({ openLocations: ["nowhere"] })).toBeNull();
    expect(readLiveCatalog({ openLocations: ["eastasia"] })).toEqual({
      openLocations: ["eastasia"],
    });
  });
});
