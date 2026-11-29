import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getMDXComponents } from "@/components/mdx";
import { RealmChip } from "@/components/site/realm-chip";
import { realmTrail } from "@/lib/realms";
import { getPageImageUrl, getPageMarkdownUrl, gitConfig } from "@/lib/shared";
import { source } from "@/lib/source";

export default async function Page(props: PageProps<"/docs/[[...slug]]">) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const markdownUrl = getPageMarkdownUrl(page).url;
  const trail = realmTrail(source.getPageTree(), page.url);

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
      <div className="flex flex-row items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={
            gitConfig
              ? `https://github.com/${gitConfig.user}/${gitConfig.repo}/blob/${gitConfig.branch}/${gitConfig.contentDir}/${page.path}`
              : undefined
          }
        />
      </div>
      <DocsBody>
        <MDX
          components={getMDXComponents({
            // this allows you to link to other pages with relative file paths
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(
  props: PageProps<"/docs/[[...slug]]">,
): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  return {
    title: page.data.title,
    description: page.data.description,
    openGraph: {
      images: getPageImageUrl(page).url,
    },
  };
}
