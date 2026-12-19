/**
 * Keeps open tabs on the deployed build. Every build bakes in its id
 * (ALCHEMY_BUILD_ID, see next.config.ts) and serves it at /version.json.
 * A tab that sees a newer id reloads quietly on its next page change; a
 * tab that hits a missing chunk from an older build reloads once.
 */

/** Baked in at build time; empty in dev. */
export const BUILD_ID = process.env.ALCHEMY_BUILD_ID ?? "";

export const VERSION_PATH = "/version.json";

/** How often a visible tab asks for the deployed build id. */
export const VERSION_POLL_MS = 5 * 60 * 1000;

/** A second chunk error inside this window shows the error page instead. */
export const CHUNK_RELOAD_WINDOW_MS = 60 * 1000;

export const CHUNK_RELOAD_KEY = "alchemy:chunk-reload-at";

const CHUNK_ERROR_PATTERNS = [
	/ChunkLoadError/i,
	/Loading (CSS )?chunk [\w-]+ failed/i,
	/Failed to fetch dynamically imported module/i,
	/error loading dynamically imported module/i,
	/Importing a module script failed/i,
	/Failed to load chunk/i,
];

/**
 * #98: what each browser says when the webpack runtime of one build asks
 * for a module that only a chunk of another build has (a tab open across a
 * release, or a chunk of an older build still in the browser cache). The
 * module's factory is missing, so `.call` runs on undefined.
 */
const MISSING_MODULE_PATTERNS = [
	/Cannot read properties of undefined \(reading 'call'\)/,
	/undefined is not an object \(evaluating '[^']*\.call'\)/,
	/can't access property "call", \S+ is undefined/,
];

/** The webpack runtime's file, the top frame of a missing-module error. */
const WEBPACK_RUNTIME_FRAME = /\/_next\/static\/chunks\/webpack-/;

/** True for the errors a browser throws when a build's files are gone. */
export function isChunkLoadError(error: unknown): boolean {
	if (!error) {
		return false;
	}
	if (typeof error === "string") {
		return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(error));
	}
	if (typeof error !== "object") {
		return false;
	}
	const { name, message, stack } = error as {
		message?: unknown;
		name?: unknown;
		stack?: unknown;
	};
	const text = `${typeof name === "string" ? name : ""}: ${
		typeof message === "string" ? message : ""
	}`;
	if (CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(text))) {
		return true;
	}
	// The same TypeError from app code is a real bug, not an old build: only
	// count it when the webpack runtime threw it.
	return (
		typeof stack === "string" &&
		WEBPACK_RUNTIME_FRAME.test(stack) &&
		MISSING_MODULE_PATTERNS.some((pattern) => pattern.test(text))
	);
}

/** Reads the build id out of a /version.json body; null when unusable. */
export function parseDeployedVersion(body: unknown): string | null {
	if (!body || typeof body !== "object") {
		return null;
	}
	const { version } = body as { version?: unknown };
	return typeof version === "string" && version.length > 0 ? version : null;
}

/** A newer build is live when both ids are known and they differ. */
export function isNewerBuild(
	current: string,
	deployed: string | null
): boolean {
	return current.length > 0 && deployed !== null && deployed !== current;
}

type ReloadStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * Claims the one guarded reload. Returns false when a reload already ran
 * within the window (so a broken deploy cannot loop) or storage is blocked.
 */
export function claimChunkReload(
	storage: ReloadStorage | null,
	now: number
): boolean {
	if (!storage) {
		return false;
	}
	try {
		const last = Number(storage.getItem(CHUNK_RELOAD_KEY));
		if (
			Number.isFinite(last) &&
			last > 0 &&
			now - last < CHUNK_RELOAD_WINDOW_MS
		) {
			return false;
		}
		storage.setItem(CHUNK_RELOAD_KEY, String(now));
		return true;
	} catch {
		return false;
	}
}

function sessionStore(): ReloadStorage | null {
	try {
		return window.sessionStorage;
	} catch {
		return null;
	}
}

/**
 * Reloads once when `error` is a missing chunk. Returns true when a reload
 * was started.
 */
export function reloadOnceForChunkError(error: unknown): boolean {
	if (typeof window === "undefined" || !isChunkLoadError(error)) {
		return false;
	}
	if (!claimChunkReload(sessionStore(), Date.now())) {
		return false;
	}
	window.location.reload();
	return true;
}
