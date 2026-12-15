import { readFile } from "node:fs/promises";
import path from "node:path";

import { replaceSiteTokens, resolveSiteUrls } from "@/lib/site";

export const revalidate = false;

/** The agent setup guide; it writes the platform's hosts as `%API_URL%` tokens. */
const GUIDE = path.join(process.cwd(), "content", "setup.md");

/**
 * `/setup.md`: the setup guide written for AI agents, with the tokens swapped
 * for this platform's real addresses (as on every docs page), so the snippets
 * an agent copies point at the real API.
 */
export async function GET() {
  const text = await readFile(GUIDE, "utf8");
  return new Response(replaceSiteTokens(text, resolveSiteUrls()), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
}
