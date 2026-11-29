import { replaceSource } from "fumadocs-core/mdx-plugins/stringifier";

import { replaceSiteTokens, resolveSiteUrls, type SiteUrls } from "./site";

/** The file a tree was parsed from; absent when a tree is built by hand. */
type SourceFile = Parameters<typeof replaceSource>[0];
type SourceNode = Parameters<typeof replaceSource>[1];

/** The parts of an mdast / MDX node this plugin reads. */
interface TreeNode {
  attributes?: { type?: string; value?: unknown }[];
  children?: TreeNode[];
  title?: string | null;
  type: string;
  url?: string;
  value?: unknown;
}

/** Node types whose `value` is text a reader sees. */
const VALUE_NODES = new Set(["code", "html", "inlineCode", "text"]);
/** Node types that carry a `url` (and an optional `title`). */
const URL_NODES = new Set(["definition", "image", "link"]);

function visit(node: TreeNode, site: SiteUrls, file?: SourceFile) {
  let changed = false;
  const swap = (text: string) => {
    const next = replaceSiteTokens(text, site);
    changed ||= next !== text;
    return next;
  };
  if (VALUE_NODES.has(node.type) && typeof node.value === "string") {
    node.value = swap(node.value);
  }
  if (URL_NODES.has(node.type)) {
    if (typeof node.url === "string") {
      node.url = swap(node.url);
    }
    if (typeof node.title === "string") {
      node.title = swap(node.title);
    }
  }
  // String attributes of JSX elements, e.g. <Card href="%APP_URL%/…">.
  for (const attribute of node.attributes ?? []) {
    if (
      attribute.type === "mdxJsxAttribute" &&
      typeof attribute.value === "string"
    ) {
      attribute.value = swap(attribute.value);
    }
  }
  // The markdown export (`llms.txt`, "copy as markdown") and the search index
  // are cut from the authored source, not from this tree, so the same swap is
  // registered for the node's source text.
  if (changed && file) {
    const authored = node as unknown as SourceNode;
    replaceSource(file, authored, (s) =>
      replaceSiteTokens(s.stringify(authored), site),
    );
  }
  for (const child of node.children ?? []) {
    visit(child, site, file);
  }
}

/**
 * Remark plugin: swap `%API_URL%`-style tokens for the platform's real
 * addresses (see `site.ts`). It runs before the search index and the
 * `llms.txt` text are built, so those show the real addresses too.
 */
export function remarkSiteUrls(options: { site?: SiteUrls } = {}) {
  const site = options.site ?? resolveSiteUrls();
  return (tree: TreeNode, file?: SourceFile) => {
    visit(tree, site, file);
  };
}
