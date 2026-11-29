/**
 * The public source repository. The headers of the site and the docs link to
 * it and show its star count.
 */
export const GITHUB_REPO = "amajorai/alchemy";
export const GITHUB_URL = `https://github.com/${GITHUB_REPO}`;
export const GITHUB_REPO_API_URL = `https://api.github.com/repos/${GITHUB_REPO}`;

/**
 * What Alchemy is, in one line: the home page headline, word for word, with no
 * full stop. The site, the docs, their tab titles and share cards say it.
 */
export const TAGLINE = "Open-source game serverless hosting platform";

/** The license of the public repository, as its LICENSE file names it. */
export const LICENSE_NAME = "AGPL-3.0";

/** How long a fetched star count is reused, in seconds. */
export const GITHUB_STARS_MAX_AGE_SECONDS = 3600;

const FETCH_TIMEOUT_MS = 5000;

/** The star count of a GitHub "get a repository" response, or null. */
export function parseStarCount(json: unknown): number | null {
	if (typeof json !== "object" || json === null) {
		return null;
	}
	const count = (json as { stargazers_count?: unknown }).stargazers_count;
	return typeof count === "number" && Number.isInteger(count) && count >= 0
		? count
		: null;
}

/** Trims to one decimal without rounding up, so 1,999 never reads as 2k. */
function oneDecimal(value: number): string {
	return (Math.floor(value * 10) / 10).toString();
}

/** A star count as a header shows it: 847, 1.2k, 12.4k, 128k, 1.2m. */
export function formatStarCount(count: number): string {
	if (count < 1000) {
		return String(count);
	}
	if (count < 100_000) {
		return `${oneDecimal(count / 1000)}k`;
	}
	if (count < 1_000_000) {
		return `${Math.floor(count / 1000)}k`;
	}
	return `${oneDecimal(count / 1_000_000)}m`;
}

/**
 * The repository's star count, or null when GitHub cannot be reached, limits
 * the caller or answers with something else. It never throws: a header must
 * render without it. Callers cache the result; there is no retry.
 */
export async function fetchGithubStars(): Promise<number | null> {
	try {
		const response = await fetch(GITHUB_REPO_API_URL, {
			headers: {
				Accept: "application/vnd.github+json",
				"X-GitHub-Api-Version": "2022-11-28",
			},
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		});
		if (!response.ok) {
			return null;
		}
		return parseStarCount(await response.json());
	} catch {
		return null;
	}
}

/** How long a failed fetch is not tried again, in milliseconds. */
export const GITHUB_STARS_RETRY_MS = 5 * 60 * 1000;

/**
 * A star loader for a cache that keeps its last value when the loader throws.
 * It throws when GitHub gave no count, so one bad answer never replaces a
 * known count. After a failure it waits GITHUB_STARS_RETRY_MS before it asks
 * GitHub again, so page renders do not queue behind a request that fails.
 */
export function createStarLoader(
	fetchStars: () => Promise<number | null> = fetchGithubStars,
	now: () => number = Date.now
): () => Promise<number> {
	let retryAt = 0;
	return async () => {
		if (now() < retryAt) {
			throw new Error("GitHub star count: waiting before the next try");
		}
		const stars = await fetchStars();
		if (stars === null) {
			retryAt = now() + GITHUB_STARS_RETRY_MS;
			throw new Error("GitHub star count: no answer");
		}
		return stars;
	};
}
