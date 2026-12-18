/** The places the "Open" menu of a docs page sends a reader. */
export type PageActionIcon =
  | "anthropic"
  | "cursor"
  | "github"
  | "markdown"
  | "openai"
  | "scira";

export interface PageActionLink {
  /** Another site, opened in a new tab. Our own pages stay in this tab. */
  external: boolean;
  href: string;
  icon: PageActionIcon;
  title: string;
}

/**
 * The menu of fumadocs' `ViewOptionsPopover`, with one change: the page's
 * own Markdown is our page, so it opens in the same tab like every other
 * link to the docs. GitHub and the AI tools are other sites.
 */
export function pageActionLinks({
  githubUrl,
  markdownUrl,
  pageUrl,
}: {
  githubUrl?: string;
  markdownUrl: string;
  /** The page the AI prompts ask to read. */
  pageUrl: string;
}): PageActionLink[] {
  const q = `Read ${pageUrl}, I want to ask questions about it.`;
  const links: PageActionLink[] = [];
  if (githubUrl) {
    links.push({
      external: true,
      href: githubUrl,
      icon: "github",
      title: "Open in GitHub",
    });
  }
  links.push(
    {
      external: false,
      href: markdownUrl,
      icon: "markdown",
      title: "View as Markdown",
    },
    {
      external: true,
      href: `https://scira.ai/?${new URLSearchParams({ q })}`,
      icon: "scira",
      title: "Open in Scira AI",
    },
    {
      external: true,
      href: `https://chatgpt.com/?${new URLSearchParams({ hints: "search", prompt: q })}`,
      icon: "openai",
      title: "Open in ChatGPT",
    },
    {
      external: true,
      href: `https://claude.ai/new?${new URLSearchParams({ q })}`,
      icon: "anthropic",
      title: "Open in Claude",
    },
    {
      external: true,
      href: `https://cursor.com/link/prompt?${new URLSearchParams({ text: q })}`,
      icon: "cursor",
      title: "Open in Cursor",
    },
  );
  return links;
}
