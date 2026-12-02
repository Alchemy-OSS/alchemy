import { DOCS_URL } from "@/lib/site";

/**
 * The "Set up with your agent" prompt of the landing page: one line a person
 * pastes into Claude, ChatGPT, Cursor or any other agent. The steps live in
 * the docs' `setup.md`, written for the agent itself, so the prompt stays one
 * line and the guide can change without a new site build.
 */
export function agentSetupPrompt(
	brandName: string,
	docsUrl: string | null
): string | null {
	if (!docsUrl) {
		return null;
	}
	return `Set up ${brandName} for me. Read ${docsUrl}/setup.md and follow its instructions.`;
}

/** The guide the prompt points at, or null without a docs site. */
export const AGENT_SETUP_GUIDE: string | null = DOCS_URL
	? `${DOCS_URL}/setup.md`
	: null;

/** The pages an agent builder reads after the prompt, on the docs site. */
export function agentLinks(
	docsUrl: string | null
): { href: string; label: string }[] {
	if (!docsUrl) {
		return [];
	}
	return [
		{ href: `${docsUrl}/docs/ai-agents/mcp`, label: "MCP server" },
		{ href: `${docsUrl}/docs/api`, label: "API" },
		{ href: `${docsUrl}/docs/ai-agents`, label: "Agent docs" },
		{ href: `${docsUrl}/llms.txt`, label: "llms.txt" },
	];
}
