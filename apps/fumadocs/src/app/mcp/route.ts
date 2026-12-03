import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { registerSearchTool, registerSourceTools } from "fumadocs-core/mcp";
import { createFromSource } from "fumadocs-core/search/server";

import { docsLlms, source } from "@/lib/source";

/**
 * The docs MCP server at `/mcp`: read-only tools over this site for any MCP
 * client (Claude Code, Cursor, Codex, ...).
 *
 * - `search`: the same search index as the docs search box.
 * - `list_pages`: the page list of `/llms.txt`.
 * - `get_page`: one page as Markdown, as `/docs/<page>.md` serves it.
 *
 * It only reads the docs: no API call, no key, no account. Each request builds
 * its own server and keeps no session (stateless HTTP; older clients are
 * served through the SDK's stateless compatibility path). This is not the
 * Alchemy MCP server that runs game servers, which is the npm package
 * `@amajorai/alchemy-mcp`.
 */
const search = createFromSource(source);

function createDocsServer(): McpServer {
  const server = new McpServer({ name: "alchemy-docs", version: "1.0.0" });
  registerSearchTool(server, search);
  registerSourceTools(server, source, docsLlms);
  return server;
}

const handler = createMcpHandler(() => createDocsServer(), {
  legacy: "stateless",
});

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handler.fetch(request);
}

export function GET(request: Request): Promise<Response> {
  return handler.fetch(request);
}

export function DELETE(request: Request): Promise<Response> {
  return handler.fetch(request);
}
