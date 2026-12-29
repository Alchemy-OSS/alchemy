import { checkEnv, envText } from "./config-values";

export const CUSTOM_IMAGES_ENV = "CUSTOM_IMAGES_ENABLED";

/**
 * `CUSTOM_IMAGES_ENABLED`: whether this platform's machines may run container
 * images of customers (`@alchemy/shared/custom-image`). Only `1` turns it on,
 * and unset or `0` is off. Every server has its own machine and no container
 * runs as root; mapping root to a user without rights (`userns-remap`) on
 * those machines is one more layer, not a condition.
 */
export function parseCustomImagesEnabled(
	env: Record<string, unknown>
): boolean {
	const value = envText(env[CUSTOM_IMAGES_ENV]) ?? "0";
	checkEnv(
		value === "0" || value === "1",
		CUSTOM_IMAGES_ENV,
		"must be 1 or 0 (it is off by default)"
	);
	return value === "1";
}
