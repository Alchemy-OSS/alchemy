/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { createStringifier } from "fumadocs-core/mdx-plugins/stringifier";

import { chartKey, chartsInSource } from "../diagrams/key";
import {
  mermaidElement,
  parseFenceMeta,
  remarkMermaidFence,
} from "./remark-mermaid-fence";

const CONTENT = join(import.meta.dir, "..", "..", "content", "docs");

/** A Markdown page with one fenced chart, and its mdast with positions. */
function fencedPage(meta: string) {
  const fence = `\`\`\`mermaid${meta}\nflowchart LR\n  A --> B\n\`\`\``;
  const source = `# Title\n\n${fence}\n\nAfter.\n`;
  const start = source.indexOf("```");
  const end = start + fence.length;
  const at = (offset: number) => ({ column: 1, line: 1, offset });
  const code = {
    lang: "mermaid",
    meta: meta.trim() || null,
    position: { end: at(end), start: at(start) },
    type: "code",
    value: "flowchart LR\n  A --> B",
  };
  const tree = {
    children: [
      {
        children: [{ type: "text", value: "Title" }],
        depth: 1,
        position: { end: at(7), start: at(0) },
        type: "heading",
      },
      code,
      {
        children: [{ type: "text", value: "After." }],
        position: {
          end: at(source.indexOf("After.") + 6),
          start: at(source.indexOf("After.")),
        },
        type: "paragraph",
      },
    ],
    position: { end: at(source.length), start: at(0) },
    type: "root",
  };
  const failures: string[] = [];
  const file = {
    data: {},
    fail(reason: string) {
      failures.push(reason);
      throw new Error(reason);
    },
    toString: () => source,
  };
  return { code, failures, file, source, tree };
}

describe("fenced mermaid blocks", () => {
  test("reads name and value pairs from the fence line", () => {
    expect(parseFenceMeta('alt="Two boxes" caption="A, then B"')).toEqual({
      alt: "Two boxes",
      caption: "A, then B",
    });
    expect(parseFenceMeta(null)).toEqual({});
  });

  test("turns the block into the drawn chart component", () => {
    const page = fencedPage(' alt="Two boxes"');
    remarkMermaidFence()(page.tree, page.file);
    expect(page.tree.children[1]).toEqual(
      mermaidElement("flowchart LR\n  A --> B", "Two boxes") as never,
    );
  });

  test("keeps the fenced source in the Markdown copy for agents", () => {
    const page = fencedPage(' alt="Two boxes"');
    remarkMermaidFence()(page.tree, page.file);
    const markdown = createStringifier(page.file as never).stringify(
      page.tree as never,
    );
    expect(markdown).toContain('```mermaid alt="Two boxes"\nflowchart LR');
    expect(markdown).not.toContain("<Mermaid");
  });

  test("fails the build when the chart has no alt text", () => {
    const page = fencedPage("");
    expect(() => remarkMermaidFence()(page.tree, page.file)).toThrow(/alt=/);
    expect(page.failures).toHaveLength(1);
  });

  test("leaves other code blocks alone", () => {
    const page = fencedPage("");
    page.code.lang = "ts";
    remarkMermaidFence()(page.tree, page.file);
    expect(page.tree.children[1]).toBe(page.code);
  });

  test("the chart finder sees both forms, in page order, with one key per chart", () => {
    const source = [
      '```mermaid alt="First"',
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      '<Mermaid alt="Second" chart={`',
      "flowchart TD",
      "  C --> D",
      "`} />",
    ].join("\r\n");
    const charts = chartsInSource(source);
    expect(charts).toHaveLength(2);
    expect(chartKey(charts[0] ?? "")).toBe(chartKey("flowchart LR\nA --> B"));
    expect(chartKey(charts[1] ?? "")).toBe(chartKey("flowchart TD\nC --> D"));
  });
});

/** Every `.mdx` file under `dir`. */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(path);
    }
    return entry.name.endsWith(".mdx") ? [path] : [];
  });
}

/** The URL of a content file: folder groups like `(start)` do not count. */
function pageUrl(file: string): string {
  const parts = relative(CONTENT, file)
    .split(sep)
    .filter((part) => !(part.startsWith("(") && part.endsWith(")")));
  const last = (parts.pop() ?? "").replace(/\.mdx$/, "");
  if (last !== "index") {
    parts.push(last);
  }
  return ["/docs", ...parts].join("/");
}

const INTERNAL_LINK = /(?:\]\(|href=["'{`]+)(\/docs(?:\/[^\s)"'`#?]*)?)/g;

describe("internal links", () => {
  const files = walk(CONTENT);
  const pages = new Set(files.map(pageUrl));

  test("finds the docs pages", () => {
    expect(pages.has("/docs")).toBe(true);
    expect(pages.size).toBeGreaterThan(20);
  });

  test("every /docs link in the content opens a page", () => {
    const broken: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(INTERNAL_LINK)) {
        const target = (match[1] ?? "").replace(/\/$/, "").replace(/\.md$/, "");
        if (!pages.has(target || "/docs")) {
          broken.push(`${relative(CONTENT, file)} -> ${match[1]}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});
