import { checkEnv, envText } from "./config-values";

export const PREVIEW_ENV = "PREVIEW_FEATURES";

/**
 * `PREVIEW_FEATURES`: whether hidden features that are finished
 * (`./lib/preview`) can be tried on complimentary servers before their
 * release. Only `1` turns it on; every other server still answers 404.
 */
export function parsePreviewFeatures(env: Record<string, unknown>): boolean {
	const value = envText(env[PREVIEW_ENV]) ?? "0";
	checkEnv(
		value === "0" || value === "1",
		PREVIEW_ENV,
		"must be 1 or 0 (it is off by default)"
	);
	return value === "1";
}
