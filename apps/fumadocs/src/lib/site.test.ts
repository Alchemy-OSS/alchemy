import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { createStringifier } from "fumadocs-core/mdx-plugins/stringifier";

import { remarkSiteUrls } from "./remark-site-urls";
import {
  findSiteTokens,
  HOSTED_SITE,
  isSiteHref,
  replaceSiteTokens,
  resolveSiteUrls,
  SITE_TOKENS,
} from "./site";

const CONTENT_DIR = join(import.meta.dir, "..", "..", "content", "docs");
const PLACEHOLDER_DOMAIN = /\bexample\.(com|org|net)\b/i;
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;

function contentFiles(dir = CONTENT_DIR): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return contentFiles(path);
    }
    return entry.name.endsWith(".mdx") || entry.name.endsWith(".md")
      ? [path]
      : [];
  });
}

const hosted = resolveSiteUrls({});

describe("resolveSiteUrls", () => {
  test("falls back to the hosted platform", () => {
    expect(hosted).toEqual({
      apiHost: new URL(HOSTED_SITE.apiUrl).host,
      apiUrl: HOSTED_SITE.apiUrl,
      appHost: new URL(HOSTED_SITE.appUrl).host,
      appUrl: HOSTED_SITE.appUrl,
      gameDnsZone: `play.${new URL(HOSTED_SITE.appUrl).host}`,
    });
  });

  test("reads an operator's own hosts and trims slashes", () => {
    expect(
      resolveSiteUrls({
        NEXT_PUBLIC_GAME_DNS_ZONE: " Play.Games.Host ",
        NEXT_PUBLIC_SERVER_URL: "https://api.games.host/",
        NEXT_PUBLIC_SITE_URL: "https://app.games.host:8443",
      }),
    ).toEqual({
      apiHost: "api.games.host",
      apiUrl: "https://api.games.host",
      appHost: "app.games.host:8443",
      appUrl: "https://app.games.host:8443",
      gameDnsZone: "play.games.host",
    });
  });

  test("derives the game zone from the app host when unset", () => {
    expect(
      resolveSiteUrls({ NEXT_PUBLIC_SITE_URL: "https://app.games.host" })
        .gameDnsZone,
    ).toBe("play.app.games.host");
  });

  test("refuses values that would print a broken address", () => {
    expect(() =>
      resolveSiteUrls({ NEXT_PUBLIC_SERVER_URL: "api.games.host" }),
    ).toThrow("NEXT_PUBLIC_SERVER_URL");
    expect(() =>
      resolveSiteUrls({ NEXT_PUBLIC_SITE_URL: "ftp://app.games.host" }),
    ).toThrow("NEXT_PUBLIC_SITE_URL");
    expect(() =>
      resolveSiteUrls({ NEXT_PUBLIC_SITE_URL: "https://app.games.host/?x=1" }),
    ).toThrow("NEXT_PUBLIC_SITE_URL");
    expect(() =>
      resolveSiteUrls({ NEXT_PUBLIC_GAME_DNS_ZONE: "https://play.games.host" }),
    ).toThrow("NEXT_PUBLIC_GAME_DNS_ZONE");
  });
});

describe("replaceSiteTokens", () => {
  test("replaces every known token", () => {
    expect(
      replaceSiteTokens(
        "curl %API_URL%/api wss://%API_HOST%/ws %APP_URL%/s %APP_HOST% mc.%GAME_DNS_ZONE%",
        hosted,
      ),
    ).toBe(
      `curl ${hosted.apiUrl}/api wss://${hosted.apiHost}/ws ${hosted.appUrl}/s ${hosted.appHost} mc.${hosted.gameDnsZone}`,
    );
  });

  test("leaves everything else alone", () => {
    const text = "50% of 100%, %UNKNOWN%, %20, $API_URL and %api_url%";
    expect(replaceSiteTokens(text, hosted)).toBe(text);
  });
});

describe("remarkSiteUrls", () => {
  test("rewrites text, code, links and JSX attributes, not other fields", () => {
    const tree = {
      children: [
        { type: "text", value: "Open %APP_URL%" },
        { type: "inlineCode", value: "mc.%GAME_DNS_ZONE%" },
        { lang: "bash", type: "code", value: "curl %API_URL%/api/status" },
        {
          children: [{ type: "text", value: "badge" }],
          title: "%APP_HOST%",
          type: "link",
          url: "%APP_URL%/s/castle",
        },
        {
          attributes: [
            { name: "href", type: "mdxJsxAttribute", value: "%APP_URL%/x" },
            { name: "open", type: "mdxJsxAttribute", value: null },
          ],
          children: [],
          name: "Card",
          type: "mdxJsxFlowElement",
        },
      ],
      type: "root",
    };
    remarkSiteUrls({ site: hosted })(tree);
    expect(JSON.stringify(tree)).not.toContain("%");
    expect(tree.children[0]?.value).toBe(`Open ${hosted.appUrl}`);
    expect(tree.children[2]?.value).toBe(`curl ${hosted.apiUrl}/api/status`);
    expect(tree.children[3]?.url).toBe(`${hosted.appUrl}/s/castle`);
    expect(tree.children[4]?.attributes?.[0]?.value).toBe(`${hosted.appUrl}/x`);
    expect(tree.children[4]?.name).toBe("Card");
  });

  test("rewrites the authored source the markdown export is cut from", () => {
    // `llms.txt` and the search index stringify the source text of a node,
    // not the tree, so the swap has to reach that too.
    const source = "Open %APP_URL% or `mc.%GAME_DNS_ZONE%`, 100% done.";
    const at = (start: number, end: number) => ({
      end: { column: end + 1, line: 1, offset: end },
      start: { column: start + 1, line: 1, offset: start },
    });
    const codeStart = source.indexOf("`");
    const codeEnd = source.lastIndexOf("`") + 1;
    const tree = {
      children: [
        {
          position: at(0, codeStart),
          type: "text",
          value: "Open %APP_URL% or ",
        },
        {
          position: at(codeStart, codeEnd),
          type: "inlineCode",
          value: "mc.%GAME_DNS_ZONE%",
        },
        {
          position: at(codeEnd, source.length),
          type: "text",
          value: ", 100% done.",
        },
      ],
      position: at(0, source.length),
      type: "root",
    };
    const file = { toString: () => source } as never;
    remarkSiteUrls({ site: hosted })(tree, file);
    expect(createStringifier(file).stringify(tree as never)).toBe(
      `Open ${hosted.appUrl} or \`mc.${hosted.gameDnsZone}\`, 100% done.`,
    );
  });
});

describe("content", () => {
  const files = contentFiles();

  test("has pages to check", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  test("shows no example.com placeholder", () => {
    const offenders = files.filter((file) =>
      PLACEHOLDER_DOMAIN.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => relative(CONTENT_DIR, file))).toEqual([]);
  });

  test("uses only known %TOKEN%s, and none in frontmatter", () => {
    const problems: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const name = relative(CONTENT_DIR, file);
      for (const token of findSiteTokens(text)) {
        if (!(token in SITE_TOKENS)) {
          problems.push(`${name}: unknown token %${token}%`);
        }
      }
      const frontmatter = FRONTMATTER.exec(text)?.[1] ?? "";
      if (findSiteTokens(frontmatter).length > 0) {
        problems.push(`${name}: token in frontmatter is not replaced`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("isSiteHref", () => {
  const site = "https://app.games.host";

  test("matches the site and its pages", () => {
    expect(isSiteHref(site, site)).toBe(true);
    expect(isSiteHref(`${site}/pricing`, site)).toBe(true);
    expect(isSiteHref(`${site}?ref=docs`, site)).toBe(true);
    expect(isSiteHref(`${site}#faq`, site)).toBe(true);
  });

  test("leaves other hosts and lookalikes alone", () => {
    expect(isSiteHref("https://github.com/Alchemy-OSS/alchemy", site)).toBe(
      false,
    );
    expect(isSiteHref("https://app.games.host.example", site)).toBe(false);
    expect(isSiteHref("/docs/quickstart", site)).toBe(false);
    expect(isSiteHref(undefined, site)).toBe(false);
    expect(isSiteHref(`${site}/pricing`, null)).toBe(false);
  });
});
