import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { GET } from "../app/setup.md/route";
import { findSiteTokens, resolveSiteUrls, SITE_TOKENS } from "./site";

const GUIDE = path.join(import.meta.dir, "..", "..", "content", "setup.md");

describe("/setup.md", () => {
  // The guide was a static file in public/, so agents copied
  // `ALCHEMY_API_URL=https://api.example.com` from it.
  test("writes the platform's hosts as tokens, never example.com", () => {
    const text = readFileSync(GUIDE, "utf8");
    expect(text).not.toContain("example.com");
    for (const token of findSiteTokens(text)) {
      expect(Object.keys(SITE_TOKENS)).toContain(token);
    }
  });

  test("serves the guide with the real API address", async () => {
    const response = await GET();
    const text = await response.text();
    expect(response.headers.get("Content-Type")).toContain("text/markdown");
    expect(findSiteTokens(text)).toEqual([]);
    expect(text).toContain(`ALCHEMY_API_URL=${resolveSiteUrls().apiUrl} `);
  });
});
