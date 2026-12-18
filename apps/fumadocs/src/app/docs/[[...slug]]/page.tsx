import { getOfferedGame } from "@alchemy/shared/game-tier";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  PageLastUpdate,
} from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { JsonLd } from "@/components/json-ld";
import { DocsLink, getMDXComponents } from "@/components/mdx";
import { RealmChip } from "@/components/site/realm-chip";
import { ViewOptions } from "@/components/site/view-options";
import { DOCS_INDEXABLE, DOCS_URL, docsAbsoluteUrl } from "@/lib/docs-site";
import { realmTrail } from "@/lib/realms";
import {
  buildDocsJsonLd,
  buildDocsMetadata,
  docsBreadcrumbs,
  gameIdOfDocsPage,
} from "@/lib/seo";
import { getPageImageUrl, getPageMarkdownUrl, gitConfig } from "@/lib/shared";
import { SITE_URL, siteHref, sitePaths } from "@/lib/site";
import { source } from "@/lib/source";

function seoPage(page: NonNullable<ReturnType<typeof source.getPage>>) {
  return {
    description: page.data.description,
    lastModified: page.data.lastModified,
    slugs: page.slugs,
    title: page.data.title,
    url: page.url,
  };
}

/** The page of the main site that sells the game a docs page is about. */
function gameSiteLink(slugs: string[]) {
  const gameId = gameIdOfDocsPage(slugs);
  const game = gameId ? getOfferedGame(gameId) : undefined;
  const href = game ? siteHref(sitePaths.game(game.id)) : null;
  return game && href ? { href, name: game.name } : null;
}

export default async function Page(props: PageProps<"/docs/[[...slug]]">) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const markdownUrl = getPageMarkdownUrl(page).url;
  const tree = source.getPageTree();
  const trail = realmTrail(tree, page.url);
  const siteGame = gameSiteLink(page.slugs);
  const seo = seoPage(page);
  const jsonLd = DOCS_URL
    ? buildDocsJsonLd(seo, docsBreadcrumbs(tree, seo), {
        docsUrl: DOCS_URL,
        imagePath: getPageImageUrl(page).url,
        siteUrl: SITE_URL,
      })
    : [];

  return (
    <DocsPage
      // The realm line below says where the page sits.
      breadcrumb={{ enabled: false }}
      full={page.data.full}
      toc={page.data.toc}
    >
      {trail ? (
        <p className="-mb-2 flex items-center gap-2 text-sm">
          <Link
            className="flex items-center gap-2 rounded-sm font-medium text-primary outline-none hover:underline focus-visible:underline"
            href={trail.realm.href}
          >
            <span aria-hidden="true" className="size-5 shrink-0">
              <RealmChip realm={trail.realm.id}>{trail.realm.icon}</RealmChip>
            </span>
            {trail.realm.title}
          </Link>
          {trail.folders.map((folder) => (
            <span className="text-muted-foreground" key={folder}>
              <span aria-hidden="true" className="me-2 opacity-60">
                /
              </span>
              {folder}
            </span>
          ))}
        </p>
      ) : null}
      {/* The display type of the main site, at the size of a docs page. */}
      <DocsTitle className="font-[450] text-[34px] leading-[1.04] tracking-[-0.055em] sm:text-[44px]">
        {page.data.title}
      </DocsTitle>
      <DocsDescription className="mb-0 max-w-2xl">
        {page.data.description}
      </DocsDescription>
      {siteGame ? (
        <p className="-mt-2 text-sm">
          <a
            className="font-medium text-primary underline-offset-4 hover:underline"
            href={siteGame.href}
          >
            {siteGame.name} server hosting on Alchemy
          </a>
          <span className="text-muted-foreground">: plans and prices</span>
        </p>
      ) : null}
      <div className="flex flex-row items-center gap-2 pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptions
          markdownUrl={markdownUrl}
          pageUrl={docsAbsoluteUrl(page.url) ?? page.url}
          githubUrl={
            gitConfig
              ? `https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/${gitConfig.contentDir}/${page.path}`
              : undefined
          }
        />
      </div>
      {jsonLd.map((data) => (
        <JsonLd data={data} key={String(data["@type"])} />
      ))}
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page, DocsLink),
          })}
        />
      </DocsBody>
      {/* The date of the page's last commit; unset without git history. */}
      {page.data.lastModified ? (
        <PageLastUpdate className="mt-8" date={page.data.lastModified} />
      ) : null}
    </DocsPage>
  );
}

// Every docs page is known at build time. Anything else gets the not-found page
// (`app/not-found.tsx`) right away, with the theme and the site around it.
export const dynamicParams = false;

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(
  props: PageProps<"/docs/[[...slug]]">,
): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  return buildDocsMetadata(seoPage(page), {
    imagePath: getPageImageUrl(page).url,
    indexable: DOCS_INDEXABLE,
  });
}
