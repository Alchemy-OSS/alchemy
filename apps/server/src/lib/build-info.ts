/**
 * The build the API runs, for log lines and error reports: the deployed
 * commit (`PLATFORM_RELEASE`, set by the platform deploy) cut to 12
 * characters like the web build id, else `dev`.
 */
export function buildShaFrom(env: Record<string, string | undefined>): string {
	const raw = env.PLATFORM_RELEASE || env.GITHUB_SHA || env.COMMIT_SHA || "";
	return raw.trim().slice(0, 12) || "dev";
}

export const BUILD_SHA = buildShaFrom(process.env);
