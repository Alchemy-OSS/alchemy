import { createLogger, errorMessage } from "../lib/logger";

/**
 * #93: Steam's public `ISteamApps/UpToDateCheck` for an installed build,
 * cached per (app, build) so every server on the same build shares one
 * check, with a timeout and a backoff per app after Steam errors.
 */

const log = createLogger("steam-update-check");

export const UP_TO_DATE_URL =
	"https://api.steampowered.com/ISteamApps/UpToDateCheck/v1/";
/** A check result is reused this long (a little under the poll interval). */
export const CHECK_CACHE_MS = 4 * 60_000;
export const CHECK_TIMEOUT_MS = 10_000;
const BACKOFF_BASE_MS = 5 * 60_000;
const BACKOFF_MAX_MS = 60 * 60_000;
/** Builds are short (`8835751`, `1.42.0.2`); anything else is refused. */
const VERSION_PATTERN = /^[0-9][0-9.]{0,31}$/;
const LINE_BREAK = /\r?\n/;
const PATCH_VERSION_LINE = /^\s*PatchVersion\s*=\s*(\S+)\s*$/i;

export type SteamCheckResult =
	| { upToDate: true }
	| { latestVersion: string; upToDate: false };

/** `PatchVersion=<build>` of a steam.inf, or null. */
export function parseSteamInfVersion(content: string): string | null {
	for (const line of content.split(LINE_BREAK)) {
		const match = PATCH_VERSION_LINE.exec(line);
		if (match?.[1] && VERSION_PATTERN.test(match[1])) {
			return match[1];
		}
	}
	return null;
}

/**
 * The UpToDateCheck answer, or null when Steam did not answer the
 * question (`success: false`, an unexpected shape).
 */
export function parseUpToDateCheck(body: unknown): SteamCheckResult | null {
	if (typeof body !== "object" || body === null) {
		return null;
	}
	const { response } = body as { response?: unknown };
	if (typeof response !== "object" || response === null) {
		return null;
	}
	const fields = response as Record<string, unknown>;
	if (fields.success !== true || typeof fields.up_to_date !== "boolean") {
		return null;
	}
	if (fields.up_to_date) {
		return { upToDate: true };
	}
	const required = fields.required_version;
	const latest =
		typeof required === "number" || typeof required === "string"
			? String(required)
			: "";
	return {
		latestVersion: VERSION_PATTERN.test(latest) ? latest : "",
		upToDate: false,
	};
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface CacheEntry {
	at: number;
	result: SteamCheckResult;
}

/** One checker per process; the watcher keeps it for its lifetime. */
export class SteamUpdateChecker {
	private readonly cache = new Map<string, CacheEntry>();
	private readonly inFlight = new Map<
		string,
		Promise<SteamCheckResult | null>
	>();
	/** Per app: failures in a row and when the next try is allowed. */
	private readonly backoff = new Map<
		number,
		{ failures: number; until: number }
	>();
	private readonly fetchFn: Fetch;

	constructor(fetchFn: Fetch = (input, init) => fetch(input, init)) {
		this.fetchFn = fetchFn;
	}

	/**
	 * Whether `version` of app `appId` is current. Null while Steam is
	 * failing (backoff) or did not answer; the caller keeps its last state.
	 */
	check(
		appId: number,
		version: string,
		now = Date.now()
	): Promise<SteamCheckResult | null> {
		const key = `${appId}:${version}`;
		const cached = this.cache.get(key);
		if (cached && now - cached.at < CHECK_CACHE_MS) {
			return Promise.resolve(cached.result);
		}
		const pause = this.backoff.get(appId);
		if (pause && now < pause.until) {
			return Promise.resolve(null);
		}
		const running = this.inFlight.get(key);
		if (running) {
			return running;
		}
		const request = this.request(appId, version, now).finally(() => {
			this.inFlight.delete(key);
		});
		this.inFlight.set(key, request);
		return request;
	}

	private async request(
		appId: number,
		version: string,
		now: number
	): Promise<SteamCheckResult | null> {
		const url = `${UP_TO_DATE_URL}?appid=${appId}&version=${encodeURIComponent(version)}`;
		let result: SteamCheckResult | null = null;
		try {
			const response = await this.fetchFn(url, {
				headers: { accept: "application/json" },
				signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
			});
			if (response.ok) {
				result = parseUpToDateCheck(await response.json());
			} else {
				log.warn("Steam update check failed", {
					appId,
					status: response.status,
				});
			}
		} catch (error) {
			log.warn("Steam update check failed", {
				appId,
				error: errorMessage(error),
			});
		}
		if (!result) {
			const failures = (this.backoff.get(appId)?.failures ?? 0) + 1;
			const wait = Math.min(
				BACKOFF_BASE_MS * 2 ** (failures - 1),
				BACKOFF_MAX_MS
			);
			this.backoff.set(appId, { failures, until: now + wait });
			return null;
		}
		this.backoff.delete(appId);
		this.cache.set(`${appId}:${version}`, { at: now, result });
		this.prune(now);
		return result;
	}

	/** Old builds drop out of the cache once stale. */
	private prune(now: number): void {
		for (const [key, entry] of this.cache) {
			if (now - entry.at >= CHECK_CACHE_MS) {
				this.cache.delete(key);
			}
		}
	}
}
