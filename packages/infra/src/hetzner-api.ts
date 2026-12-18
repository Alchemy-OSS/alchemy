/**
 * Minimal client for the Hetzner Cloud API, used at plan time by the
 * stacks (existing waker types, control-plane address, stock) and by the
 * operator scripts (`scripts/hetzner-preflight.ts`,
 * `scripts/check-unit-economics.ts`; the writers are
 * `scripts/heal-game-firewalls.ts` via {@link hetznerPost} and
 * `scripts/build-game-image.ts` via {@link hetznerPost} and
 * {@link hetznerDelete}). Side-effect free: nothing runs on import and
 * `fetch` is injectable for tests. Every request has a timeout; only GETs
 * are retried (issue #64).
 */

export const HETZNER_API_URL = "https://api.hetzner.cloud/v1";

/** Page size of list endpoints (Hetzner's maximum). */
const PER_PAGE = 50;
/** Upper bound of pages read from one list endpoint (2500 items). */
const MAX_PAGES = 50;
const ERROR_BODY_LIMIT = 300;
const DEFAULT_TIMEOUT_MS = 30_000;
/**
 * Tries of one GET (on 429, 5xx, a network error or a timeout). Writes are
 * sent once: a retried `POST /servers` could create a second server.
 */
const READ_TRIES = 3;
/** First backoff of a retried GET; doubled per try, plus up to as much jitter. */
const RETRY_BASE_MS = 500;
/** The longest `Retry-After` honoured. */
const MAX_RETRY_AFTER_MS = 30_000;

export type FetchLike = (
	input: string,
	init?: {
		body?: string;
		headers?: Record<string, string>;
		method?: string;
		signal?: AbortSignal;
	}
) => Promise<Response>;

export interface HetznerClientOptions {
	/** Base URL (tests); default {@link HETZNER_API_URL}. */
	readonly baseUrl?: string;
	readonly fetch?: FetchLike;
	/** The caller's signal: an abort stops the request at once, never retried. */
	readonly signal?: AbortSignal;
	/** Wait between retries of a GET (tests). */
	readonly sleep?: (ms: number) => Promise<void>;
	/** Abort one request after this long (default 30 s). */
	readonly timeoutMs?: number;
	readonly token: string;
}

export class HetznerApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number, options?: ErrorOptions) {
		super(message, options);
		this.name = "HetznerApiError";
		this.status = status;
	}
}

const buildUrl = (
	baseUrl: string,
	path: string,
	query: Record<string, string | number | undefined>
): string => {
	const url = new URL(`${baseUrl}${path}`);
	for (const [key, value] of Object.entries(query)) {
		if (value !== undefined && value !== "") {
			url.searchParams.set(key, String(value));
		}
	}
	return url.toString();
};

type HetznerMethod = "DELETE" | "GET" | "POST" | "PUT";
type FetchInit = NonNullable<Parameters<FetchLike>[1]>;

const defaultSleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

/** `Retry-After` (seconds or an HTTP date) in ms, capped; null when absent. */
const retryAfterMs = (response: Response): number | null => {
	const value = response.headers.get("retry-after");
	if (!value) {
		return null;
	}
	const seconds = Number(value);
	const ms = Number.isFinite(seconds)
		? seconds * 1000
		: Date.parse(value) - Date.now();
	return Number.isFinite(ms) && ms >= 0
		? Math.min(MAX_RETRY_AFTER_MS, ms)
		: null;
};

/** Exponential backoff with jitter before try `attempt + 1`. */
const backoffMs = (attempt: number): number => {
	const base = RETRY_BASE_MS * 2 ** (attempt - 1);
	return base + Math.random() * base;
};

/**
 * One try under the timeout, combined with the caller's signal. The
 * caller's abort is thrown as is; the timeout becomes a
 * {@link HetznerApiError} 504.
 */
async function attemptOnce(
	doFetch: FetchLike,
	url: string,
	init: FetchInit,
	options: HetznerClientOptions,
	operation: string
): Promise<Response> {
	options.signal?.throwIfAborted();
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const timeout = AbortSignal.timeout(timeoutMs);
	const signal = options.signal
		? AbortSignal.any([options.signal, timeout])
		: timeout;
	const outcome: unknown = await doFetch(url, { ...init, signal }).catch(
		(error: unknown) => error
	);
	if (outcome instanceof Response) {
		return outcome;
	}
	if (timeout.aborted && !options.signal?.aborted) {
		throw new HetznerApiError(
			`Hetzner ${operation} timed out after ${timeoutMs} ms`,
			504,
			{ cause: outcome }
		);
	}
	throw outcome;
}

/**
 * The response of a request; a GET is tried up to {@link READ_TRIES}
 * times on 429, 5xx, a network error or a timeout, waiting `Retry-After`
 * when given, else a backoff. Other methods are sent once.
 */
async function sendWithRetries(
	method: HetznerMethod,
	url: string,
	init: FetchInit,
	options: HetznerClientOptions,
	operation: string
): Promise<Response> {
	const doFetch = options.fetch ?? (fetch as unknown as FetchLike);
	const wait = options.sleep ?? defaultSleep;
	const tries = method === "GET" ? READ_TRIES : 1;
	for (let attempt = 1; ; attempt += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: a retry waits for the try before it
		const outcome: unknown = await attemptOnce(
			doFetch,
			url,
			init,
			options,
			operation
		).catch((error: unknown) => error);
		const isResponse = outcome instanceof Response;
		const retryable = isResponse
			? outcome.status === 429 || outcome.status >= 500
			: !options.signal?.aborted;
		if (attempt >= tries || !retryable) {
			if (isResponse) {
				return outcome;
			}
			throw outcome;
		}
		let delay = backoffMs(attempt);
		if (isResponse) {
			delay = retryAfterMs(outcome) ?? delay;
			await outcome.body?.cancel();
		}
		await wait(delay);
	}
}

/**
 * One request with the token; throws {@link HetznerApiError} on non-2xx.
 * Resolves with the parsed JSON body, or null for an empty one (`204`).
 */
async function hetznerRequest(
	method: HetznerMethod,
	path: string,
	options: HetznerClientOptions,
	request: {
		readonly body?: unknown;
		readonly query?: Record<string, string | number | undefined>;
	} = {}
): Promise<unknown> {
	if (!options.token) {
		throw new Error(`A Hetzner API token is required for ${method} ${path}`);
	}
	const headers: Record<string, string> = {
		Accept: "application/json",
		Authorization: `Bearer ${options.token}`,
	};
	if (request.body !== undefined) {
		headers["Content-Type"] = "application/json";
	}
	const response = await sendWithRetries(
		method,
		buildUrl(options.baseUrl ?? HETZNER_API_URL, path, request.query ?? {}),
		{
			...(request.body === undefined
				? {}
				: { body: JSON.stringify(request.body) }),
			headers,
			method,
		},
		options,
		`${method} ${path}`
	);
	if (!response.ok) {
		const text = await response.text().catch(() => "");
		throw new HetznerApiError(
			`Hetzner ${method} ${path} failed: ${response.status} ${text.slice(0, ERROR_BODY_LIMIT)}`,
			response.status
		);
	}
	const text = await response.text();
	return text === "" ? null : JSON.parse(text);
}

/** `GET <path>` with the token; throws {@link HetznerApiError} on non-2xx. */
export function hetznerGet(
	path: string,
	options: HetznerClientOptions,
	query: Record<string, string | number | undefined> = {}
): Promise<unknown> {
	return hetznerRequest("GET", path, options, { query });
}

/** `POST <path>` with a JSON body; throws {@link HetznerApiError} on non-2xx. */
export function hetznerPost(
	path: string,
	options: HetznerClientOptions,
	body: unknown
): Promise<unknown> {
	return hetznerRequest("POST", path, options, { body });
}

/** `PUT <path>` with a JSON body (an update); throws {@link HetznerApiError} on non-2xx. */
export function hetznerPut(
	path: string,
	options: HetznerClientOptions,
	body: unknown
): Promise<unknown> {
	return hetznerRequest("PUT", path, options, { body });
}

/**
 * `DELETE <path>`; throws {@link HetznerApiError} on non-2xx. Resolves with
 * the body (an action for a Server) or null (`204`, e.g. an Image).
 */
export function hetznerDelete(
	path: string,
	options: HetznerClientOptions
): Promise<unknown> {
	return hetznerRequest("DELETE", path, options);
}

interface Paginated {
	meta?: { pagination?: { next_page?: number | null } | null } | null;
}

/**
 * Every item of a paginated list endpoint (`key` is the array property,
 * e.g. `"servers"`), following `meta.pagination.next_page`.
 */
export async function hetznerList<T>(
	path: string,
	key: string,
	options: HetznerClientOptions,
	query: Record<string, string | number | undefined> = {}
): Promise<T[]> {
	const items: T[] = [];
	let page: number | null = 1;
	for (let read = 0; page !== null && read < MAX_PAGES; read += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: pages are sequential (next_page comes from the previous one)
		const body = (await hetznerGet(path, options, {
			...query,
			page,
			per_page: PER_PAGE,
		})) as Paginated & Record<string, unknown>;
		const list = body[key];
		if (!Array.isArray(list)) {
			throw new Error(`Hetzner GET ${path}: response has no "${key}" array`);
		}
		items.push(...(list as T[]));
		page = body.meta?.pagination?.next_page ?? null;
	}
	return items;
}

/** Hetzner label selector from `{ key: value }` pairs (`a=b,c=d`). */
export const labelSelector = (labels: Record<string, string>): string =>
	Object.entries(labels)
		.map(([key, value]) => `${key}=${value}`)
		.join(",");
