/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { pageActionLinks } from "./page-actions";

const PAGE = "https://docs.example.com/docs/panel/backups";

describe("pageActionLinks", () => {
  test("the page's own Markdown stays in this tab", () => {
    const links = pageActionLinks({
      markdownUrl: "/llms.mdx/docs/panel/backups",
      pageUrl: PAGE,
    });
    const markdown = links.find((link) => link.icon === "markdown");
    expect(markdown).toEqual({
      external: false,
      href: "/llms.mdx/docs/panel/backups",
      icon: "markdown",
      title: "View as Markdown",
    });
  });

  test("every other site opens in a new tab", () => {
    const links = pageActionLinks({
      githubUrl: "https://github.com/o/r/blob/main/content/docs/a.mdx",
      markdownUrl: "/llms.mdx/docs/a",
      pageUrl: PAGE,
    });
    const others = links.filter((link) => link.icon !== "markdown");
    expect(others.map((link) => link.icon)).toEqual([
      "github",
      "scira",
      "openai",
      "anthropic",
      "cursor",
    ]);
    for (const link of others) {
      expect(link.external).toBe(true);
      expect(link.href.startsWith("https://")).toBe(true);
    }
  });

  test("the AI prompts name the page", () => {
    const links = pageActionLinks({ markdownUrl: "/m", pageUrl: PAGE });
    const claude = links.find((link) => link.icon === "anthropic");
    expect(new URL(claude?.href ?? "").searchParams.get("q")).toBe(
      `Read ${PAGE}, I want to ask questions about it.`,
    );
  });

  test("leaves GitHub out when the docs have no repository", () => {
    const links = pageActionLinks({ markdownUrl: "/m", pageUrl: PAGE });
    expect(links.some((link) => link.icon === "github")).toBe(false);
  });
});
