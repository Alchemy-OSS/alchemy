import { BRAND_MARK_PATH, BRAND_MARK_VIEWBOX } from "@alchemy/shared/brand";
import { generateOGImage } from "fumadocs-ui/og";
import { notFound } from "next/navigation";

import { DOCS_SITE_NAME, docsSeoTitle, OG_IMAGE_SIZE } from "@/lib/seo";
import { getPageImageUrl } from "@/lib/shared";
import { source } from "@/lib/source";

export const revalidate = false;

/** Long titles get a smaller size, so they stay on two lines. */
function titleSize(title: string): number {
  if (title.length > 40) {
    return 60;
  }
  return title.length > 24 ? 70 : 82;
}

export async function GET(
  _req: Request,
  { params }: RouteContext<"/og/docs/[...slug]">,
) {
  const { slug } = await params;
  const page = source.getPage(slug.slice(0, -1));
  if (!page) notFound();

  const title = docsSeoTitle({ slugs: page.slugs, title: page.data.title });

  // The share card of the main site: black, white type and the slime mark.
  return generateOGImage({
    ...OG_IMAGE_SIZE,
    description: page.data.description ? (
      <span style={{ fontSize: 36, lineHeight: 1.3 }}>
        {page.data.description}
      </span>
    ) : undefined,
    icon: (
      <svg
        aria-hidden="true"
        height={56}
        viewBox={BRAND_MARK_VIEWBOX}
        width={56}
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d={BRAND_MARK_PATH} fill="#ffffff" fillRule="evenodd" />
      </svg>
    ),
    primaryColor: "rgba(255,255,255,0.16)",
    primaryTextColor: "#ffffff",
    site: DOCS_SITE_NAME,
    title: (
      <span style={{ fontSize: titleSize(title), lineHeight: 1.05 }}>
        {title}
      </span>
    ),
  });
}

export function generateStaticParams() {
  return source.getPages().map((page) => ({
    lang: page.locale,
    slug: getPageImageUrl(page).segments,
  }));
}
