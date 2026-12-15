/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { buildLlmsIndex, LLMS_AGENT_LINKS } from "./llms-index";

const CONTENT = join(import.meta.dir, "../../content/docs");
const PUBLIC = join(import.meta.dir, "../../public");
const APP = join(import.meta.dir, "../app");

const fumadocsIndex = `# Alchemy

- Get started: Deploy your first server in a few minutes.
  - [Quickstart](/docs/quickstart): Deploy your first server.`;

const DOCS_PREFIX = /^\/docs\/?/;
const GROUP = /^\(.+\)$/;

/**
 * Whether an MDX file serves a docs URL (`/docs/a/b#x`). Folders in
 * brackets, such as `(account)`, add nothing to the URL.
 */
function docsFileExists(url: string): boolean {
  const path = (url.split("#")[0] ?? "").replace(DOCS_PREFIX, "");
  const roots: string[] = JSON.parse(
    readFileSync(join(CONTENT, "meta.json"), "utf8"),
  ).pages;
  const bases = ["", ...roots.filter((root) => GROUP.test(root))];
  return bases.some(
    (base) =>
      existsSync(join(CONTENT, base, `${path}.mdx`)) ||
      existsSync(join(CONTENT, base, path, "index.mdx")),
  );
}

describe("llms.txt head", () => {
  const text = buildLlmsIndex(fumadocsIndex, [
    "Team Fortress 2",
    "Counter-Strike 2",
  ]);
  const lines = text.split("\n");

  test("leads with the title and a one-paragraph summary", () => {
    expect(lines[0]).toBe("# Alchemy");
    expect(lines[1]).toBe("");
    expect(
      lines[2]?.startsWith("> Alchemy is a game server hosting platform"),
    ).toBe(true);
    expect(lines[2]).toContain("Team Fortress 2, Counter-Strike 2");
  });

  test("keeps one title and the whole page list after the agent links", () => {
    expect(text.match(/^# /gm)).toHaveLength(1);
    expect(text.indexOf("## For AI agents")).toBeLessThan(
      text.indexOf("## Docs"),
    );
    expect(text).toContain(
      "  - [Quickstart](/docs/quickstart): Deploy your first server.",
    );
  });

  test("links the setup guide, MCP, SDK, OpenAPI and skills pages", () => {
    for (const url of [
      "/setup.md",
      "/docs/ai-agents/mcp",
      "/docs/ai-agents#sdk-and-cli",
      "/docs/api/api-keys#openapi",
      "/docs/ai-agents/skills",
    ]) {
      expect(text).toContain(`](${url})`);
    }
  });

  test("every agent link points at a page or file that exists", () => {
    for (const link of LLMS_AGENT_LINKS) {
      if (link.url.startsWith("/docs")) {
        expect({ ok: docsFileExists(link.url), url: link.url }).toEqual({
          ok: true,
          url: link.url,
        });
      } else {
        // A static file in public/, or a route that serves it (/setup.md).
        const served =
          existsSync(join(PUBLIC, link.url)) ||
          existsSync(join(APP, link.url, "route.ts"));
        expect({ ok: served, url: link.url }).toEqual({
          ok: true,
          url: link.url,
        });
      }
    }
  });

  test("writes no price, since prices change and live on the plans page", () => {
    expect(text).not.toMatch(/[$€£]\s?\d/);
    expect(text).not.toMatch(/\b(trial|free tier)\b/i);
  });

  test("an empty game list still gives a clean sentence", () => {
    expect(buildLlmsIndex(fumadocsIndex, [])).toContain("Pick a game, a plan");
  });
});
