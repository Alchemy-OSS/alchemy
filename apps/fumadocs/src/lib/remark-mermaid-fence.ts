import { replaceSource } from "fumadocs-core/mdx-plugins/stringifier";

/*
 * A fenced Mermaid block becomes the drawn `<Mermaid>` chart of
 * components/diagrams.tsx, so a page can write a chart as plain Markdown:
 *
 *     ```mermaid alt="What the chart shows"
 *     flowchart LR
 *       A --> B
 *     ```
 *
 * `alt` is required, as it is on `<Mermaid>`: a chart without it fails the
 * build. `caption` is optional. The Markdown copy of the page (llms.txt, the
 * `.md` URLs) keeps the fenced block as written, so agents read the source.
 */

interface CodeNode {
  lang?: string | null;
  meta?: string | null;
  position?: unknown;
  type: "code";
  value: string;
}

interface ParentNode {
  children: TreeNode[];
}

type TreeNode = { children?: TreeNode[]; type: string } & Partial<CodeNode>;

interface MdxAttribute {
  name: string;
  type: "mdxJsxAttribute";
  value: string;
}

export interface MermaidFenceFile {
  fail: (reason: string, options?: { place?: unknown }) => never;
}

/** `name="value"` pairs of a code block's meta string. */
export function parseFenceMeta(meta: string | null | undefined) {
  const out: Record<string, string> = {};
  for (const match of (meta ?? "").matchAll(/(\w+)="([^"]*)"/g)) {
    const [, key, value] = match;
    if (key) {
      out[key] = value ?? "";
    }
  }
  return out;
}

/** The `<Mermaid>` element a fenced block turns into. */
export function mermaidElement(chart: string, alt: string, caption?: string) {
  const attributes: MdxAttribute[] = [
    { name: "alt", type: "mdxJsxAttribute", value: alt },
    { name: "chart", type: "mdxJsxAttribute", value: chart.trim() },
  ];
  if (caption) {
    attributes.push({
      name: "caption",
      type: "mdxJsxAttribute",
      value: caption,
    });
  }
  return {
    attributes,
    children: [],
    name: "Mermaid",
    type: "mdxJsxFlowElement",
  };
}

function visit(
  node: TreeNode,
  replace: (code: CodeNode, parent: ParentNode, index: number) => void,
) {
  const children = node.children;
  if (!children) {
    return;
  }
  for (const [index, child] of children.entries()) {
    if (child.type === "code") {
      replace(child as CodeNode, node as ParentNode, index);
    } else {
      visit(child, replace);
    }
  }
}

export function remarkMermaidFence() {
  // biome-ignore lint/suspicious/noExplicitAny: unified passes its own tree and VFile types, which this app does not depend on
  return (tree: any, file: any) => {
    visit(tree as TreeNode, (code, parent, index) => {
      if (code.lang !== "mermaid" || !code.value.trim()) {
        return;
      }
      const { alt, caption } = parseFenceMeta(code.meta);
      if (!alt) {
        (file as MermaidFenceFile).fail(
          'A ```mermaid block needs alt="..." after the language: one sentence for people who cannot see the chart.',
          { place: code.position },
        );
        return;
      }
      // Keep the fenced block in the Markdown copy of the page.
      replaceSource(file, code as never, (s) => s.stringify(code as never));
      parent.children[index] = mermaidElement(
        code.value,
        alt,
        caption,
      ) as unknown as TreeNode;
    });
  };
}
