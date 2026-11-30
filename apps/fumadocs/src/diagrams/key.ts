import { createHash } from "node:crypto";

/**
 * The text of a Mermaid chart as it is keyed and drawn. Line endings, the
 * blank lines around it and the indentation of its lines do not matter (MDX
 * strips indentation inside an attribute, and none of the chart types used
 * here depends on it); everything else does.
 */
export function normalizeChart(chart: string): string {
  return chart
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
}

/**
 * Key of a rendered chart in `diagrams.generated.ts`. It is a hash of the
 * chart's text, so an edited chart never shows a stale drawing: it shows its
 * source until `bun scripts/render-diagrams.ts` has drawn it again.
 */
export function chartKey(chart: string): string {
  return createHash("sha256")
    .update(normalizeChart(chart))
    .digest("hex")
    .slice(0, 12);
}

const COMPONENT_CHART = /<Mermaid\b[^>]*?\bchart=\{`([\s\S]*?)`\}/g;
const FENCED_CHART =
  /^[ \t]*```mermaid\b[^\n]*\n([\s\S]*?)\n[ \t]*```[ \t]*\r?$/gm;

/**
 * The Mermaid charts of one MDX page, as written: each
 * `<Mermaid chart={`...`} />` and each fenced ```mermaid block, in page order.
 */
export function chartsInSource(source: string): string[] {
  const found: { at: number; chart: string }[] = [];
  for (const pattern of [COMPONENT_CHART, FENCED_CHART]) {
    for (const match of source.matchAll(pattern)) {
      found.push({ at: match.index ?? 0, chart: match[1] ?? "" });
    }
  }
  return found.sort((a, b) => a.at - b.at).map((item) => item.chart);
}
