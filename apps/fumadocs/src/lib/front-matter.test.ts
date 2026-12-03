/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { GAME_LIST } from "@alchemy/shared/games";

import {
  buildDocsSitemap,
  docsSeoTitle,
  isUnindexedDocsPage,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_DESCRIPTION_LENGTH,
} from "./seo";

/*
 * Reads every page of content/docs from disk when the test runs, so pages
 * that other branches add are held to the same rules: a title and a real
 * description, unique in search results, short enough not to be cut.
 */

const CONTENT_DIR = join(import.meta.dir, "..", "..", "content", "docs");
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const GROUP = /^\(.+\)$/;
const PAGE_FILE = /\.mdx?$/;
const NO_TRIALS = /\b(free trial|trial|try (it )?(for )?free|free tier)\b/i;

interface ContentPage {
  description: unknown;
  file: string;
  slugs: string[];
  title: unknown;
  url: string;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(path);
    }
    return PAGE_FILE.test(entry.name) ? [path] : [];
  });
}

/** The slugs Fumadocs gives a file: groups dropped, index pages at their folder. */
function slugsOf(file: string): string[] {
  const parts = relative(CONTENT_DIR, file).split(sep);
  const name = (parts.pop() ?? "").replace(PAGE_FILE, "");
  const folders = parts.filter((part) => !GROUP.test(part));
  return name === "index" ? folders : [...folders, name];
}

function readPages(): ContentPage[] {
  return walk(CONTENT_DIR).map((file) => {
    const text = readFileSync(file, "utf8");
    const raw = FRONT_MATTER.exec(text)?.[1];
    const data = (raw ? Bun.YAML.parse(raw) : {}) as Record<string, unknown>;
    const slugs = slugsOf(file);
    return {
      description: data.description,
      file: relative(CONTENT_DIR, file),
      slugs,
      title: data.title,
      url: ["/docs", ...slugs].join("/"),
    };
  });
}

const ALL_PAGES = readPages();
/** The pages search engines see; the generated endpoint pages are not. */
const PAGES = ALL_PAGES.filter((page) => !isUnindexedDocsPage(page.slugs));

/** Values that more than one page uses, with the pages that use them. */
function duplicates(values: [key: string, file: string][]): string[] {
  const seen = new Map<string, string[]>();
  for (const [key, file] of values) {
    seen.set(key, [...(seen.get(key) ?? []), file]);
  }
  return [...seen]
    .filter(([, files]) => files.length > 1)
    .map(([key, files]) => `"${key}" in ${files.join(", ")}`);
}

describe("docs front matter", () => {
  test("finds the docs pages", () => {
    expect(PAGES.length).toBeGreaterThan(20);
    expect(PAGES.map((page) => page.url)).toContain("/docs");
  });

  test("every page has a title", () => {
    const missing = ALL_PAGES.filter(
      (page) => typeof page.title !== "string" || !page.title.trim(),
    ).map((page) => page.file);
    expect(missing).toEqual([]);
  });

  test("every page has a description of a useful length", () => {
    const bad = PAGES.filter((page) => {
      const text = typeof page.description === "string" ? page.description : "";
      return (
        text.trim().length < MIN_DESCRIPTION_LENGTH ||
        text.length > MAX_DESCRIPTION_LENGTH
      );
    }).map((page) => `${page.file} (${String(page.description).length})`);
    expect(bad).toEqual([]);
  });

  test("no two pages share a description", () => {
    expect(
      duplicates(
        PAGES.map((page) => [
          String(page.description).trim().toLowerCase(),
          page.file,
        ]),
      ),
    ).toEqual([]);
  });

  test("no two pages share a search title, and none is cut", () => {
    const titles = PAGES.map(
      (page) =>
        [
          docsSeoTitle({ slugs: page.slugs, title: String(page.title) }),
          page.file,
        ] as [string, string],
    );
    expect(
      duplicates(titles.map(([title, file]) => [title.toLowerCase(), file])),
    ).toEqual([]);
    expect(
      titles
        .filter(([title]) => title.length > MAX_TITLE_LENGTH)
        .map(([title, file]) => `${file}: ${title}`),
    ).toEqual([]);
  });

  test("no title or description offers a trial", () => {
    const offending = PAGES.filter((page) =>
      NO_TRIALS.test(`${String(page.title)} ${String(page.description)}`),
    ).map((page) => page.file);
    expect(offending).toEqual([]);
  });

  test("every game has a guide under /docs/games, where the site links", () => {
    const urls = new Set(PAGES.map((page) => page.url));
    const missing = GAME_LIST.filter(
      (game) => !urls.has(`/docs/games/${game.id}`),
    ).map((game) => game.id);
    expect(missing).toEqual([]);
  });

  test("the sitemap lists every page once at an absolute URL", () => {
    const entries = buildDocsSitemap(PAGES, {
      docsUrl: "https://docs.example.com",
      indexable: true,
    });
    const urls = entries.map((entry) => entry.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.sort()).toEqual(
      [
        ...new Set(PAGES.map((page) => `https://docs.example.com${page.url}`)),
      ].sort(),
    );
  });
});
