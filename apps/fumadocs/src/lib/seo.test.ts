/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type * as PageTree from "fumadocs-core/page-tree";

import {
  buildDocsJsonLd,
  buildDocsMetadata,
  buildDocsSitemap,
  DOCS_HOME_TITLE,
  docsBreadcrumbs,
  docsSeoTitle,
  gameIdOfDocsPage,
  serializeJsonLd,
} from "./seo";

const page = (name: string, url: string): PageTree.Item => ({
  name,
  type: "page",
  url,
});

const folder = (
  id: string,
  name: string,
  children: PageTree.Node[],
  extra: Partial<PageTree.Folder> = {},
): PageTree.Folder => ({ $id: id, children, name, type: "folder", ...extra });

const TREE: PageTree.Root = {
  children: [
    folder("(start)", "Get started", [page("Quickstart", "/docs/quickstart")], {
      index: page("Introduction", "/docs"),
      root: true,
    }),
    folder("games", "Games", [page("Counter-Strike 2", "/docs/games/cs2")], {
      index: page("Games overview", "/docs/games"),
      root: true,
    }),
    folder(
      "(help)",
      "Help",
      [
        page("Getting help", "/docs/support"),
        folder(
          "(help)/troubleshooting",
          "Troubleshooting",
          [page("Counter-Strike 2", "/docs/troubleshooting/cs2")],
          { index: page("Troubleshooting", "/docs/troubleshooting") },
        ),
      ],
      { root: true },
    ),
  ],
  name: "Docs",
};

const CS2 = {
  description: "Set up a CS2 server.",
  slugs: ["games", "cs2"],
  title: "Counter-Strike 2",
  url: "/docs/games/cs2",
};

const IMAGE = "/og/docs/games/cs2/image.png";

describe("docsSeoTitle", () => {
  test("game guides target server hosting searches", () => {
    expect(docsSeoTitle(CS2)).toBe("Counter-Strike 2 server hosting and setup");
    expect(
      docsSeoTitle({
        slugs: ["troubleshooting", "tf2"],
        title: "Team Fortress 2",
      }),
    ).toBe("Team Fortress 2 server troubleshooting");
  });

  test("does not repeat the word server", () => {
    expect(
      docsSeoTitle({ slugs: ["games", "x"], title: "X dedicated server" }),
    ).toBe("X dedicated server");
  });

  test("tells apart pages that share a sidebar title", () => {
    const titles = [
      docsSeoTitle({ slugs: ["panel", "backups"], title: "Backups" }),
      docsSeoTitle({ slugs: ["api", "backups"], title: "Backups" }),
      docsSeoTitle({
        slugs: ["api", "reference", "backups"],
        title: "Backups",
      }),
    ];
    expect(titles).toEqual(["Backups", "Backups API", "Backups API reference"]);
  });

  test("does not repeat the word API", () => {
    expect(
      docsSeoTitle({ slugs: ["api", "api-keys"], title: "API keys" }),
    ).toBe("API keys");
    expect(
      docsSeoTitle({ slugs: ["api", "reference"], title: "Reference" }),
    ).toBe("API reference");
  });

  test("leaves section index pages and other pages alone", () => {
    expect(docsSeoTitle({ slugs: ["games"], title: "Games overview" })).toBe(
      "Games overview",
    );
    expect(docsSeoTitle({ slugs: ["api"], title: "API overview" })).toBe(
      "API overview",
    );
    expect(docsSeoTitle({ slugs: [], title: "Introduction" })).toBe(
      DOCS_HOME_TITLE,
    );
  });
});

describe("gameIdOfDocsPage", () => {
  test("knows game guides and their troubleshooting pages", () => {
    expect(gameIdOfDocsPage(["games", "cs2"])).toBe("cs2");
    expect(gameIdOfDocsPage(["troubleshooting", "minecraft-java"])).toBe(
      "minecraft-java",
    );
  });

  test("refuses other pages and unknown games", () => {
    expect(gameIdOfDocsPage(["games"])).toBeNull();
    expect(gameIdOfDocsPage(["games", "not-a-game"])).toBeNull();
    expect(gameIdOfDocsPage(["panel", "cs2"])).toBeNull();
    expect(gameIdOfDocsPage(["games", "cs2", "extra"])).toBeNull();
  });
});

describe("buildDocsMetadata", () => {
  test("sets the canonical only when indexing is on", () => {
    const on = buildDocsMetadata(CS2, { imagePath: IMAGE, indexable: true });
    const off = buildDocsMetadata(CS2, { imagePath: IMAGE, indexable: false });
    expect(on.alternates?.canonical).toBe("/docs/games/cs2");
    expect(off.alternates).toBeUndefined();
  });

  test("gives Open Graph and Twitter the page title, text and image", () => {
    const meta = buildDocsMetadata(CS2, { imagePath: IMAGE, indexable: true });
    expect(meta.title).toBe("Counter-Strike 2 server hosting and setup");
    expect(meta.description).toBe(CS2.description);
    expect(meta.openGraph).toMatchObject({
      description: CS2.description,
      images: [{ height: 630, url: IMAGE, width: 1200 }],
      title: "Counter-Strike 2 server hosting and setup",
      type: "article",
      url: "/docs/games/cs2",
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      images: [IMAGE],
    });
  });

  test("the docs home keeps its full title out of the template", () => {
    const meta = buildDocsMetadata(
      { slugs: [], title: "Introduction", url: "/docs" },
      { imagePath: "/og/docs/image.png", indexable: true },
    );
    expect(meta.title).toEqual({ absolute: DOCS_HOME_TITLE });
    expect(meta.openGraph).toMatchObject({ type: "website" });
  });
});

describe("docsBreadcrumbs", () => {
  test("follows the realm and folders down to the page", () => {
    expect(
      docsBreadcrumbs(TREE, {
        title: "Counter-Strike 2",
        url: "/docs/troubleshooting/cs2",
      }),
    ).toEqual([
      { name: "Help", url: "/docs/support" },
      { name: "Troubleshooting", url: "/docs/troubleshooting" },
      { name: "Counter-Strike 2", url: "/docs/troubleshooting/cs2" },
    ]);
  });

  test("merges a realm into its own first page", () => {
    expect(
      docsBreadcrumbs(TREE, { title: "Games overview", url: "/docs/games" }),
    ).toEqual([{ name: "Games overview", url: "/docs/games" }]);
    expect(
      docsBreadcrumbs(TREE, { title: "Quickstart", url: "/docs/quickstart" }),
    ).toEqual([
      { name: "Get started", url: "/docs" },
      { name: "Quickstart", url: "/docs/quickstart" },
    ]);
  });

  test("a page missing from the tree is a single crumb", () => {
    expect(docsBreadcrumbs(TREE, { title: "Lost", url: "/docs/lost" })).toEqual(
      [{ name: "Lost", url: "/docs/lost" }],
    );
  });
});

describe("buildDocsJsonLd", () => {
  const options = {
    docsUrl: "https://docs.example.com",
    imagePath: IMAGE,
    siteUrl: "https://example.com",
  };

  test("describes the page as a TechArticle with absolute URLs", () => {
    const [article] = buildDocsJsonLd(CS2, [], options);
    expect(article).toMatchObject({
      "@type": "TechArticle",
      description: CS2.description,
      headline: "Counter-Strike 2",
      image: "https://docs.example.com/og/docs/games/cs2/image.png",
      publisher: { name: "Alchemy", url: "https://example.com" },
      url: "https://docs.example.com/docs/games/cs2",
    });
    expect(article).not.toHaveProperty("dateModified");
    expect(article).not.toHaveProperty("aggregateRating");
  });

  test("adds dateModified only when git knows it", () => {
    const [article] = buildDocsJsonLd(
      { ...CS2, lastModified: new Date("2026-11-01T10:00:00Z") },
      [],
      options,
    );
    expect(article?.dateModified).toBe("2026-11-01T10:00:00.000Z");
  });

  test("adds a BreadcrumbList only for a trail of two or more", () => {
    const crumbs = docsBreadcrumbs(TREE, CS2);
    const blocks = buildDocsJsonLd(CS2, crumbs, options);
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toMatchObject({
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          item: "https://docs.example.com/docs/games",
          name: "Games",
          position: 1,
        },
        {
          item: "https://docs.example.com/docs/games/cs2",
          name: "Counter-Strike 2",
          position: 2,
        },
      ],
    });
    expect(buildDocsJsonLd(CS2, crumbs.slice(-1), options)).toHaveLength(1);
  });
});

describe("serializeJsonLd", () => {
  test("cannot close the script tag and still parses to the same data", () => {
    const data = { headline: "</script><script>alert(1)</script>" };
    const json = serializeJsonLd(data);
    expect(json).not.toContain("<");
    expect(JSON.parse(json)).toEqual(data);
  });
});

describe("buildDocsSitemap", () => {
  const pages = [
    { url: "/docs" },
    { lastModified: new Date("2026-11-01T00:00:00Z"), url: "/docs/games/cs2" },
    { url: "/docs" },
  ];

  test("is empty while indexing is off or the docs have no URL", () => {
    expect(
      buildDocsSitemap(pages, {
        docsUrl: "https://d.example",
        indexable: false,
      }),
    ).toEqual([]);
    expect(buildDocsSitemap(pages, { docsUrl: null, indexable: true })).toEqual(
      [],
    );
  });

  test("lists each page once, with lastModified only when known", () => {
    expect(
      buildDocsSitemap(pages, {
        docsUrl: "https://d.example",
        indexable: true,
      }),
    ).toEqual([
      { url: "https://d.example/docs" },
      {
        lastModified: new Date("2026-11-01T00:00:00Z"),
        url: "https://d.example/docs/games/cs2",
      },
    ]);
  });
});
