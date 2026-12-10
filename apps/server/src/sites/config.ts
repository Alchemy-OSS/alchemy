import { join, resolve } from "node:path";

import { CustomDomainHostSchema, isInsideZone } from "@alchemy/shared/domains";

import { parsePublicFilesS3Config } from "../services/public-files/config";
import type { PublicFilesS3Config } from "../services/public-files/s3";

/**
 * Settings of the community website add-on, read from the environment.
 *
 *   SITES_DNS_ZONE        zone of site addresses (`<label>.<zone>`). Unset: the add-on is not offered.
 *   SITES_PORT            port of the sites process (default {@link DEFAULT_SITES_PORT}).
 *   PUBLIC_FILES_S3_*     private bucket of uploaded files (same seven settings as BACKUP_S3_*).
 *
 * Both the API and the sites process call {@link sitesSettings}. The sites
 * process reads plain `process.env` and needs only the settings named in
 * {@link sitesSettingsFromEnv}; it is never given the API's secrets.
 */

export const DEFAULT_SITES_PORT = 3100;

export interface SitesPlatform {
	/** Billing is switched off (preview, local development): a site needs no payment. */
	billingDisabled: boolean;
	/** Zone of game addresses (`GS_DNS_ZONE`), for the "how to join" block. */
	gameDnsZone: string | null;
	localDataRoot: string;
	nodeEnv: string;
	/**
	 * Hosts of the panel and the API. The sites zone may not be one of
	 * them, inside one of them, or a parent of one of them.
	 */
	platformHosts: readonly string[];
	publicWebUrl: string | null;
	supportEmail: string | null;
}

export interface SitesSettings extends SitesPlatform {
	/** The add-on can be used on this platform. */
	enabled: boolean;
	port: number;
	s3: PublicFilesS3Config | null;
	/** Sites zone, lowercase, no trailing dot; null when unset. */
	zone: string | null;
}

const blank = (value: string | undefined | null): string | null =>
	value && value.trim() !== "" ? value.trim() : null;

const MAX_PORT = 65_535;

function parsePort(raw: string | null): number {
	if (raw === null) {
		return DEFAULT_SITES_PORT;
	}
	const port = Number(raw);
	if (!(Number.isInteger(port) && port >= 1 && port <= MAX_PORT)) {
		throw new Error("SITES_PORT must be a port number between 1 and 65535");
	}
	return port;
}

/** Host of a URL, lowercase, without a port; null when `value` is not a URL. */
export function hostOf(value: string | null | undefined): string | null {
	if (!value) {
		return null;
	}
	try {
		return new URL(value).hostname.toLowerCase() || null;
	} catch {
		return null;
	}
}

/**
 * Check `SITES_DNS_ZONE`. Site pages are customer content, so they must
 * never be served from a host that the panel or the API also uses: a zone
 * equal to such a host, inside it, or above it is refused, and so is any
 * overlap with the game address zone (a site label and a game label would
 * then be the same DNS name).
 *
 * This check cannot tell whether two different host names share a
 * registrable domain (`app.example.com` and `sites.example.com`). Use a
 * separate registrable domain for the sites zone in production; see the
 * add-on report, "For Infra".
 */
export function parseSitesZone(
	raw: string | null,
	platform: Pick<SitesPlatform, "gameDnsZone" | "nodeEnv" | "platformHosts">
): string | null {
	if (raw === null) {
		return null;
	}
	const parsed = CustomDomainHostSchema.safeParse(raw);
	if (!parsed.success) {
		throw new Error(
			"SITES_DNS_ZONE must be a domain name such as sites.example.com"
		);
	}
	const zone = parsed.data;
	const others = [...platform.platformHosts, platform.gameDnsZone].filter(
		(host): host is string => Boolean(host)
	);
	for (const other of others) {
		const lower = other.toLowerCase();
		// Outside production a panel on `localhost` may have its preview sites
		// under `<zone>.localhost`: browsers open those names on this machine
		// without any DNS, and nothing there is a real customer's.
		if (lower === "localhost" && platform.nodeEnv !== "production") {
			continue;
		}
		if (isInsideZone(lower, zone) || isInsideZone(zone, lower)) {
			throw new Error(
				`SITES_DNS_ZONE (${zone}) must not overlap ${lower}: customer sites need host names of their own`
			);
		}
	}
	return zone;
}

/** The settings for a platform. Throws on a bad zone, port or bucket setting, so a typo fails the start. */
export function sitesSettings(
	env: Record<string, string | undefined>,
	platform: SitesPlatform
): SitesSettings {
	const zone = parseSitesZone(blank(env.SITES_DNS_ZONE), platform);
	const s3 = parsePublicFilesS3Config(env);
	return {
		...platform,
		// In production the API and the sites process run in different
		// containers, so files on a local disk would not be shared: a bucket
		// is needed there.
		enabled:
			zone !== null && (s3 !== null || platform.nodeEnv !== "production"),
		port: parsePort(blank(env.SITES_PORT)),
		s3,
		zone,
	};
}

/**
 * Settings of the sites process, from plain environment variables:
 * SITES_DNS_ZONE, SITES_PORT, PUBLIC_FILES_S3_*, GS_DNS_ZONE, NODE_ENV,
 * LOCAL_DATA_ROOT (or REPO_ROOT), PUBLIC_WEB_URL, SUPPORT_EMAIL, and, for
 * the overlap check only, BETTER_AUTH_URL, PUBLIC_API_URL and CORS_ORIGIN.
 */
export function sitesSettingsFromEnv(
	env: Record<string, string | undefined>,
	defaultRepoRoot: string
): SitesSettings {
	const repoRoot = resolve(blank(env.REPO_ROOT) ?? defaultRepoRoot);
	const publicWebUrl = blank(env.PUBLIC_WEB_URL) ?? blank(env.CORS_ORIGIN);
	return sitesSettings(env, {
		billingDisabled: (blank(env.BILLING_MODE) ?? "disabled") === "disabled",
		gameDnsZone: blank(env.GS_DNS_ZONE),
		localDataRoot: resolve(
			blank(env.LOCAL_DATA_ROOT) ?? join(repoRoot, ".alchemy-local")
		),
		nodeEnv: blank(env.NODE_ENV) ?? "development",
		platformHosts: [
			hostOf(blank(env.BETTER_AUTH_URL)),
			hostOf(blank(env.PUBLIC_API_URL)),
			hostOf(blank(env.CORS_ORIGIN)),
			hostOf(blank(env.PUBLIC_WEB_URL)),
		].filter((host): host is string => host !== null),
		publicWebUrl,
		supportEmail: blank(env.SUPPORT_EMAIL),
	});
}
