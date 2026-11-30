import { serializeJsonLd } from "@/lib/seo";

/**
 * Structured data for search engines, escaped by serializeJsonLd so page text
 * cannot close the script tag.
 */
export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD needs raw JSON; serializeJsonLd escapes "<".
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
      type="application/ld+json"
    />
  );
}
