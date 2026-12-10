import { ADDON_PRICES } from "@alchemy/shared/addon-prices";
import type { SiteLimitsDto } from "@alchemy/shared/sites";

const MIB = 1024 * 1024;

/**
 * Caps of one community website. The total storage is the website add-on's
 * own limit in `ADDON_PRICES.website` (`packages/shared/src/addon-prices.ts`);
 * the others bound abuse of that storage, each with its reason. Nothing
 * else in the code holds a site limit.
 */
export interface SiteLimits extends SiteLimitsDto {
	/** Saves (pages, settings, uploads) one user may make per minute. */
	savesPerMinute: number;
}

export function siteLimits(): SiteLimits {
	return {
		maxCustomDomains: 1, // one site per server, so one domain each
		maxFileBytes: 256 * MIB, // a quarter of the storage: one file cannot fill it
		maxFiles: 200, // about 5 MB a file on average in 1 GB, enough for a site
		maxPages: 20, // a community site is a handful of pages
		maxTotalBytes: ADDON_PRICES.website.limits.storageMb * MIB, // 1 GB on the Volume costs $0.07 a month
		savesPerMinute: 30, // one save every 2 seconds: editing, never scripted floods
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
