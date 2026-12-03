/**
 * The head of `/llms.txt` (https://llmstxt.org): a title, a one-paragraph
 * summary of the product, then the links an agent needs first (setup guide,
 * MCP server, SDK, OpenAPI, skills, Markdown pages), then the page list that
 * Fumadocs builds from the docs tree.
 *
 * Prices are never written here: agents read them from the plans page or the
 * API, so this file cannot go stale when a price changes.
 */

export const LLMS_TITLE = "Alchemy";

/** One paragraph about the product. Game names come from the catalog. */
export function llmsSummary(gameNames: readonly string[]): string {
  const games = gameNames.length > 0 ? ` (${gameNames.join(", ")})` : "";
  return `Alchemy is a game server hosting platform you can drive from code. Pick a game${games}, a plan and a region, and each server gets a machine of its own, an address players connect to, a full web panel, backups, schedules and mods. Servers sleep when nobody is playing and wake when players come back. Everything the panel does goes through a public REST API with API keys, so AI agents can run servers through the Alchemy MCP server, the TypeScript SDK and CLI, or the API with its OpenAPI document.`;
}

/** Links an agent should read before the page list, in order. */
export const LLMS_AGENT_LINKS: readonly {
  description: string;
  title: string;
  url: string;
}[] = [
  {
    description:
      "A guide written for agents: connect with the API key from the environment, read-only first, ask the person before any purchase.",
    title: "Setup guide for agents",
    url: "/setup.md",
  },
  {
    description:
      "What agents can do with Alchemy and the three ways to connect.",
    title: "AI agents overview",
    url: "/docs/ai-agents",
  },
  {
    description:
      "The MCP server @amajorai/alchemy-mcp: setup per client, every tool, settings and safety.",
    title: "MCP server",
    url: "/docs/ai-agents/mcp",
  },
  {
    description:
      "The TypeScript SDK and CLI @amajorai/alchemy-sdk and the REST API.",
    title: "SDK and API",
    url: "/docs/ai-agents#sdk-and-cli",
  },
  {
    description:
      "GET /api/openapi.json on the API address: an OpenAPI 3.1 document of every public route, no sign-in needed.",
    title: "OpenAPI document",
    url: "/docs/api/api-keys#openapi",
  },
  {
    description:
      "Plan, quote, approve, apply and wait: how an agent buys and builds a server while the person keeps control of money.",
    title: "Let an agent build your server",
    url: "/docs/ai-agents/build-with-an-agent",
  },
  {
    description:
      "Agent Skills in the skills/ folder of the Alchemy repository, and how to install them.",
    title: "Agent Skills",
    url: "/docs/ai-agents/skills",
  },
  {
    description:
      "Every page as Markdown (/docs/<page>.md) and the full docs in one file (/llms-full.txt).",
    title: "llms.txt and Markdown docs",
    url: "/docs/ai-agents/llms",
  },
  {
    description:
      "POST /mcp on this docs site: a read-only MCP server to search the docs and read any page as Markdown. No key needed.",
    title: "Docs MCP server",
    url: "/docs/ai-agents/llms#docs-mcp-server",
  },
  {
    description:
      "Plans and how billing works. Prices live here, not in this file.",
    title: "Plans and billing",
    url: "/docs/billing",
  },
];

const LEADING_TITLE = /^# [^\n]*\n+(?:> [^\n]*\n+)?/;

/**
 * Put the summary and the agent links in front of the page list that
 * `llms().index()` from fumadocs-core returns. Its own title line (and
 * blockquote, when the docs root has a description) is replaced.
 */
export function buildLlmsIndex(
  pageList: string,
  gameNames: readonly string[],
): string {
  const pages = pageList.replace(LEADING_TITLE, "").trim();
  const links = LLMS_AGENT_LINKS.map(
    (link) => `- [${link.title}](${link.url}): ${link.description}`,
  );
  return [
    `# ${LLMS_TITLE}`,
    "",
    `> ${llmsSummary(gameNames)}`,
    "",
    "## For AI agents",
    "",
    ...links,
    "",
    "## Docs",
    "",
    pages,
    "",
  ].join("\n");
}
