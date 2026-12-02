import type { SiteLimitsDto } from "@alchemy/shared/sites";

const MIB = 1024 * 1024;

/**
 * Caps of one community website. Every number here is a placeholder until
 * the owner decides; they move to `ADDON_PRICES.website` in
 * `packages/shared/src/addon-prices.ts` (owned by the add-ons catalog),
 * and this function then reads them from there. Nothing else in the code
 * holds a site limit.
 */
export interface SiteLimits extends SiteLimitsDto {
	/** Saves (pages, settings, uploads) one user may make per minute. */
	savesPerMinute: number;
}

export function siteLimits(): SiteLimits {
	return {
		maxCustomDomains: 1, // PLACEHOLDER: owner decides, moves to addon-prices.ts
		maxFileBytes: 256 * MIB, // PLACEHOLDER: owner decides, moves to addon-prices.ts
		maxFiles: 200, // PLACEHOLDER: owner decides, moves to addon-prices.ts
		maxPages: 20, // PLACEHOLDER: owner decides, moves to addon-prices.ts
		maxTotalBytes: 1024 * MIB, // PLACEHOLDER: owner decides, moves to addon-prices.ts
		savesPerMinute: 30, // PLACEHOLDER: owner decides, moves to addon-prices.ts
	};
}

/** The limits a client is shown (`SiteResponse.limits`). */
export function siteLimitsDto(limits: SiteLimits): SiteLimitsDto {
	return {
		maxCustomDomains: limits.maxCustomDomains,
		maxFileBytes: limits.maxFileBytes,
		maxFiles: limits.maxFiles,
		maxPages: limits.maxPages,
		maxTotalBytes: limits.maxTotalBytes,
	};
}
