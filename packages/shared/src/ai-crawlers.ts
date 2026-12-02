/**
 * robots.txt rules for the public site and the docs: AI crawlers and AI
 * search crawlers may read public pages, private paths stay closed to every
 * crawler, and nothing is open while indexing is switched off.
 *
 * A crawler that finds a group naming it ignores the `*` group, so the AI
 * group repeats the private paths. The tokens are the ones each company
 * documents (read 30 Nov 2026):
 * - OpenAI https://developers.openai.com/api/docs/bots
 * - Anthropic https://support.claude.com/en/articles/8896518
 * - Perplexity https://docs.perplexity.ai/guides/bots
 * - Google https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers
 * - Apple https://support.apple.com/en-us/119829
 */

export const AI_CRAWLERS = [
	"GPTBot",
	"OAI-SearchBot",
	"ChatGPT-User",
	"ClaudeBot",
	"Claude-SearchBot",
	"Claude-User",
	"PerplexityBot",
	"Perplexity-User",
	"Google-Extended",
	"Applebot-Extended",
] as const;

/** One group of a robots.txt, in the shape Next's `MetadataRoute.Robots` takes. */
export interface RobotsRule {
	allow?: string | string[];
	disallow?: string | string[];
	userAgent: string | string[];
}

export interface RobotsFile {
	host?: string;
	rules: RobotsRule[];
	sitemap?: string;
}

export interface RobotsInput {
	/** Paths to name as allowed for AI crawlers, besides "/". */
	agentPaths?: readonly string[];
	/** Origin used for `host` and the sitemap line, without a trailing slash. */
	baseUrl: string | null;
	/** False on previews and unconfigured deployments. */
	indexable: boolean;
	/** Paths no crawler may read, such as the dashboard. */
	privatePaths: readonly string[];
}

/**
 * The robots.txt of a public app. Off (or without a base URL) it is one rule
 * that closes "/" to every crawler, AI crawlers included, with no sitemap.
 */
export function buildRobots(input: RobotsInput): RobotsFile {
	if (!(input.indexable && input.baseUrl)) {
		return { rules: [{ disallow: "/", userAgent: "*" }] };
	}
	const disallow = [...input.privatePaths];
	return {
		host: input.baseUrl,
		rules: [
			{ allow: "/", disallow, userAgent: "*" },
			{
				allow: ["/", ...(input.agentPaths ?? [])],
				disallow,
				userAgent: [...AI_CRAWLERS],
			},
		],
		sitemap: `${input.baseUrl}/sitemap.xml`,
	};
}

/** `1` or `true` (any case, spaces ignored) switch indexing on. */
export function indexingSwitchOn(value: string | undefined): boolean {
	const normalized = value?.trim().toLowerCase();
	return normalized === "1" || normalized === "true";
}
