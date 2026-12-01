/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { docsRobots, publicDocsUrl } from "./docs-robots";

const CLOSED = { rules: [{ disallow: "/", userAgent: "*" }] };

describe("docs robots.txt", () => {
  test("off by default: every crawler is shut out and there is no sitemap", () => {
    expect(docsRobots({})).toEqual(CLOSED);
    expect(
      docsRobots({ NEXT_PUBLIC_DOCS_URL: "https://docs.alchemy.example" }),
    ).toEqual(CLOSED);
  });

  test("the switch alone, or with a local URL, stays off", () => {
    expect(docsRobots({ NEXT_PUBLIC_DOCS_INDEXING: "1" })).toEqual(CLOSED);
    expect(
      docsRobots({
        NEXT_PUBLIC_DOCS_INDEXING: "1",
        NEXT_PUBLIC_DOCS_URL: "http://localhost:4000",
      }),
    ).toEqual(CLOSED);
  });

  test("on: AI crawlers may read the docs and llms files, the search API stays closed", () => {
    const robots = docsRobots({
      NEXT_PUBLIC_DOCS_INDEXING: "true",
      NEXT_PUBLIC_DOCS_URL: "https://docs.alchemy.example/",
    });
    expect(robots.sitemap).toBe("https://docs.alchemy.example/sitemap.xml");
    for (const rule of robots.rules) {
      expect(rule.disallow).toEqual(["/api/"]);
    }
    const agents = robots.rules.find(
      (rule) =>
        Array.isArray(rule.userAgent) && rule.userAgent.includes("ClaudeBot"),
    );
    expect(agents?.allow).toContain("/llms.txt");
    expect(agents?.allow).toContain("/setup.md");
  });
});

describe("publicDocsUrl", () => {
  test("keeps a public https origin without the trailing slash", () => {
    expect(publicDocsUrl(" https://docs.alchemy.example/ ")).toBe(
      "https://docs.alchemy.example",
    );
  });

  test("refuses local, non-web and broken values", () => {
    for (const value of [
      undefined,
      "",
      "http://127.0.0.1:4000",
      "ftp://docs.alchemy.example",
      "not a url",
    ]) {
      expect(publicDocsUrl(value)).toBeNull();
    }
  });
});
