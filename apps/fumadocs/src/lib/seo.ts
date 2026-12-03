import { getGame } from "@alchemy/shared/games";
import type * as PageTree from "fumadocs-core/page-tree";
import type { Metadata, MetadataRoute } from "next";

import { pagesOf } from "./realms";
import { appName } from "./shared";

/*
 * Search metadata of the docs: page titles, the metadata object of a page,
 * its JSON-LD and the sitemap. Every builder is pure, so the tests run them
 * without the content bundle; the page and the sitemap route pass in the
 * Fumadocs page and the docs URL.
 */

export const DOCS_SITE_NAME = `${appName} Docs`;
export const DOCS_TITLE_TEMPLATE = `%s · ${DOCS_SITE_NAME}`;

/** Title of the docs home in search results, without the template. */
export const DOCS_HOME_TITLE = `${DOCS_SITE_NAME}: game server hosting and setup guides`;

/** Search engines cut titles and snippets past these lengths. */
export const MAX_TITLE_LENGTH = 60;
export const MAX_DESCRIPTION_LENGTH = 155;
export const MIN_DESCRIPTION_LENGTH = 50;

export const OG_IMAGE_SIZE = { height: 630, width: 1200 } as const;

export interface SeoPage {
  description?: string;
  /** From git when the build has history, else unknown. */
  lastModified?: Date;
  /** Path segments under /docs, as Fumadocs gives them. */
  slugs: string[];
  title: string;
  /** Path of the page, such as /docs/games/cs2. */
  url: string;
}

/** The game a docs page is about: a game guide or its troubleshooting page. */
export function gameIdOfDocsPage(slugs: string[]): string | null {
  const [section, id] = slugs;
  if (slugs.length !== 2 || !id) {
    return null;
  }
  if (section !== "games" && section !== "troubleshooting") {
    return null;
  }
  return getGame(id)?.id ?? null;
}

/**
 * The generated endpoint pages (`api/explorer/<tag>/<route>`, one per API
 * route). The reference pages cover the same routes in search, so these stay
 * out of it: no index, not in the sitemap, and not held to the front matter
 * rules of `front-matter.test.ts`. The explorer's own index page is indexed.
 */
export function isUnindexedDocsPage(slugs: readonly string[]): boolean {
  return slugs[0] === "api" && slugs[1] === "explorer" && slugs.length > 2;
}

const SERVER_WORD = /\bserver\b/i;
const API_WORD = /\bAPI\b/;

/**
 * The title of a page in search results and the browser tab, before the
 * " · Alchemy Docs" template. The sidebar keeps the short front matter title;
 * this adds what a search needs to tell pages apart, such as "API" on the API
 * guides (unless the title already says API) and "server hosting and setup"
 * on a game guide, so pages that share
 * a sidebar title (Backups in the panel, the API and the reference) do not
 * share a search title.
 */
export function docsSeoTitle(page: Pick<SeoPage, "slugs" | "title">): string {
  const { slugs, title } = page;
  if (slugs.length === 0) {
    return DOCS_HOME_TITLE;
  }
  const [section] = slugs;
  const leaf = slugs.length === 2;
  if (section === "games" && leaf) {
    return SERVER_WORD.test(title)
      ? title
      : `${title} server hosting and setup`;
  }
  if (section === "troubleshooting" && leaf) {
    return SERVER_WORD.test(title) ? title : `${title} server troubleshooting`;
  }
  if (section === "api" && slugs[1] === "reference") {
    if (slugs.length === 3) {
      return `${title} API reference`;
    }
    if (leaf && !API_WORD.test(title)) {
      return `API ${title.toLowerCase()}`;
    }
  }
  if (section === "api" && leaf && !API_WORD.test(title)) {
    return `${title} API`;
  }
  return title;
}

export interface DocsSeoOptions {
  /** Path of the page's share image, such as /og/docs/cs2/image.png. */
  imagePath: string;
  /** The launch switch: without it no canonical is set. */
  indexable: boolean;
}

/**
 * The metadata of a docs page: title, description, canonical (only when the
 * docs may be indexed, so a preview never claims to be the main copy), and
 * Open Graph and Twitter cards with the page's share image.
 */
export function buildDocsMetadata(
  page: SeoPage,
  options: DocsSeoOptions,
): Metadata {
  const title = docsSeoTitle(page);
  const isHome = page.slugs.length === 0;
  const image = {
    alt: title,
    height: OG_IMAGE_SIZE.height,
    url: options.imagePath,
    width: OG_IMAGE_SIZE.width,
  };
  return {
    ...(options.indexable ? { alternates: { canonical: page.url } } : {}),
    description: page.description,
    openGraph: {
      description: page.description,
      images: [image],
      siteName: DOCS_SITE_NAME,
      title,
      type: isHome ? "website" : "article",
      url: page.url,
    },
    title: isHome ? { absolute: title } : title,
    twitter: {
      card: "summary_large_image",
      description: page.description,
      images: [options.imagePath],
      title,
    },
  };
}

export interface Crumb {
  name: string;
  /** Path of the crumb's page. */
  url: string;
}

function folderUrl(folder: PageTree.Folder): string | undefined {
  return folder.index?.url ?? pagesOf(folder)[0]?.url;
}

function crumbsTo(
  node: PageTree.Root | PageTree.Folder,
  url: string,
): Crumb[] | null {
  for (const child of node.children) {
    if (child.type === "page" && child.url === url) {
      return [];
    }
    if (child.type !== "folder") {
      continue;
    }
    const below =
      child.index?.url === url ? [] : (crumbsTo(child, url) ?? null);
    if (below) {
      const href = folderUrl(child);
      const own =
        href && typeof child.name === "string"
          ? [{ name: child.name, url: href }]
          : [];
      return [...own, ...below];
    }
  }
  return null;
}

/**
 * The trail of a page for BreadcrumbList, as the realm line above its title
 * shows it: the realm (at its first page), the folders on the way down (each
 * at its first page) and the page itself. A crumb that leads to the same page
 * as the one before it is merged into it, keeping the later, closer name, so
 * the first page of a realm is a single crumb.
 */
export function docsBreadcrumbs(
  tree: PageTree.Root,
  page: Pick<SeoPage, "title" | "url">,
): Crumb[] {
  const all = [
    ...(crumbsTo(tree, page.url) ?? []),
    { name: page.title, url: page.url },
  ];
  const crumbs: Crumb[] = [];
  for (const crumb of all) {
    const last = crumbs.at(-1);
    if (last?.url === crumb.url) {
      crumbs[crumbs.length - 1] = crumb;
    } else if (!crumbs.some((seen) => seen.url === crumb.url)) {
      crumbs.push(crumb);
    }
  }
  return crumbs;
}

export interface JsonLdOptions {
  docsUrl: string;
  imagePath: string;
  /** Origin of the main site, the publisher's address. */
  siteUrl: string | null;
}

function absolute(base: string, path: string): string {
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

/**
 * JSON-LD of a docs page: a TechArticle with what the page shows (its title
 * as headline, its description) and, when the page has a trail, a
 * BreadcrumbList that matches the realm line above the title.
 */
export function buildDocsJsonLd(
  page: SeoPage,
  crumbs: Crumb[],
  options: JsonLdOptions,
): Record<string, unknown>[] {
  const url = absolute(options.docsUrl, page.url);
  const publisher: Record<string, unknown> = {
    "@type": "Organization",
    name: appName,
    ...(options.siteUrl ? { url: options.siteUrl } : {}),
  };
  const article: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    ...(page.lastModified
      ? { dateModified: page.lastModified.toISOString() }
      : {}),
    ...(page.description ? { description: page.description } : {}),
    headline: page.title,
    image: absolute(options.docsUrl, options.imagePath),
    inLanguage: "en",
    isPartOf: {
      "@type": "WebSite",
      name: DOCS_SITE_NAME,
      url: absolute(options.docsUrl, "/docs"),
    },
    mainEntityOfPage: url,
    publisher,
    url,
  };
  if (crumbs.length < 2) {
    return [article];
  }
  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      item: absolute(options.docsUrl, crumb.url),
      name: crumb.name,
      position: index + 1,
    })),
  };
  return [article, breadcrumbs];
}

/**
 * JSON for a `<script type="application/ld+json">`. `<` is escaped so text
 * such as "</script>" in a title cannot end the script early.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export interface SitemapOptions {
  docsUrl: string | null;
  indexable: boolean;
}

/**
 * The docs sitemap: every page once, with its last change when git knows
 * it. Empty while the docs may not be indexed.
 */
export function buildDocsSitemap(
  pages: Pick<SeoPage, "lastModified" | "url">[],
  options: SitemapOptions,
): MetadataRoute.Sitemap {
  const { docsUrl } = options;
  if (!(options.indexable && docsUrl)) {
    return [];
  }
  const seen = new Set<string>();
  const entries: MetadataRoute.Sitemap = [];
  for (const page of pages) {
    if (seen.has(page.url)) {
      continue;
    }
    seen.add(page.url);
    entries.push({
      ...(page.lastModified ? { lastModified: page.lastModified } : {}),
      url: absolute(docsUrl, page.url),
    });
  }
  return entries;
}
