/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { guidesFirst, isApiQuery, type SearchRow } from "./search-order";

// The live answer for "backups", trimmed: three API pages came first.
const ROWS: SearchRow[] = [
  { type: "page", url: "/docs/api/backups" },
  { type: "text", url: "/docs/api/backups" },
  { type: "page", url: "/docs/api/reference/backups" },
  {
    type: "heading",
    url: "/docs/api/reference/backups#what-backups-leave-out",
  },
  { type: "page", url: "/docs/panel/backups" },
  { type: "heading", url: "/docs/panel/backups#offsite-copies" },
  { type: "text", url: "/docs/panel/backups#creating-a-backup" },
  { type: "page", url: "/docs/api" },
  { type: "text", url: "/docs/api#permissions" },
  { type: "page", url: "/docs/self-hosting/disaster-recovery" },
];

describe("guidesFirst", () => {
  test("puts the guides before the API pages, each with its own lines", () => {
    expect(guidesFirst(ROWS, "backups").map((row) => row.url)).toEqual([
      "/docs/panel/backups",
      "/docs/panel/backups#offsite-copies",
      "/docs/panel/backups#creating-a-backup",
      "/docs/self-hosting/disaster-recovery",
      "/docs/api/backups",
      "/docs/api/backups",
      "/docs/api/reference/backups",
      "/docs/api/reference/backups#what-backups-leave-out",
      "/docs/api",
      "/docs/api#permissions",
    ]);
  });

  test("keeps the engine's order when the search names the API", () => {
    for (const query of [
      "backups api",
      "POST backups",
      "/servers/:id",
      "SDK",
    ]) {
      expect(guidesFirst(ROWS, query)).toEqual(ROWS);
    }
  });

  test("does not take a guide under /docs/api-something for the API", () => {
    const rows: SearchRow[] = [
      { type: "page", url: "/docs/api" },
      { type: "page", url: "/docs/api-keys" },
    ];
    expect(guidesFirst(rows, "keys").map((row) => row.url)).toEqual([
      "/docs/api-keys",
      "/docs/api",
    ]);
  });
});

describe("isApiQuery", () => {
  test("reads API words as whole words only", () => {
    expect(isApiQuery("api keys")).toBe(true);
    expect(isApiQuery("DELETE /servers/:id")).toBe(true);
    expect(isApiQuery("delete a server")).toBe(false);
    expect(isApiQuery("rapid restart")).toBe(false);
    expect(isApiQuery("getting started")).toBe(false);
    expect(isApiQuery("backups")).toBe(false);
  });
});
