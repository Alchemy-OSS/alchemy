import { toApiError } from "./api-error";
import {
	AlchemyError,
	ApiError,
	ConnectionError,
	STARTS_PAUSED_CODE,
	TimeoutError,
} from "./errors";
import {
	followTask,
	LONG_TASKS_CAPABILITY,
	startedTask,
	TASKS_PATH,
} from "./long-tasks";
import { sleep } from "./sleep";
import type {
	ApiPath,
	CallArgs,
	HttpMethod,
	Operation,
	RequestOptions,
	ResponseOf,
} from "./types";
import { VERSION } from "./version";

export const API_KEY_ENV = "ALCHEMY_API_KEY";
/** Holds the address of the API when no `baseUrl` is passed. */
export const BASE_URL_ENV = "ALCHEMY_API_URL";

const READ_TIMEOUT_MS = 30_000;
/** A change can take longer; the proxy in front of the API ends it at 100 s. */
const CHANGE_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RETRIES = 2;
/** A longer `Retry-After` than this is returned to the caller, not slept. */
const MAX_RETRY_AFTER_SECONDS = 30;
const BACKOFF_BASE_MS = 250;
/**
 * What this client can read, sent with every request: the API leaves out
 * games, plans, regions and permissions for clients that do not say so. The
 * same list as `CURRENT_VISIBLE_CAPABILITIES` of the API contract (a test
 * compares them). `long-tasks` is not in it: it changes long requests into
 * a `202` with a task, so only `json()`, which follows the task, adds it.
 */
export const CAPABILITIES_HEADER = "X-Alchemy-Client-Capabilities";
export const CAPABILITIES = "plans-v5,games-v8,members-admin,regions-azure";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** 5xx codes that describe the server's state: a retry cannot fix them. */
const NOT_TRANSIENT = new Set([
	"agent_offline",
	"billing_not_configured",
	STARTS_PAUSED_CODE,
]);
const TRANSIENT_STATUS = new Set([502, 503, 504]);
const TRAILING_SLASHES = /\/+$/;
const PATH_PARAM = /\{(\w+)\}/g;

export interface AlchemyOptions {
	/**
	 * Allow `http://` for hosts other than localhost. Off by default, because
	 * the API key would cross the network unencrypted.
	 */
	allowInsecureHttp?: boolean;
	/** A personal API key (`agc_...`). Defaults to the `ALCHEMY_API_KEY` variable. */
	apiKey?: string;
	/**
	 * Address of your Alchemy API, for example `https://api.example.com`.
	 * Defaults to the `ALCHEMY_API_URL` variable. There is no built-in
	 * address: the client throws when neither is set.
	 */
	baseUrl?: string;
	/** A `fetch` to use instead of the global one (tests, proxies). */
	fetch?: typeof globalThis.fetch;
	/** Retries after the first attempt for rate limits and failed reads. */
	maxRetries?: number;
	/**
	 * Time limit of each attempt, in milliseconds. Defaults to 30 seconds for
	 * reads and 2 minutes for changes. It does not count while a file is
	 * uploaded or downloaded, or while long work such as extracting an archive
	 * is followed to its end.
	 */
	timeoutMs?: number;
	/** Added to the `User-Agent`, for example `my-bot/1.2`. */
	userAgent?: string;
}

type QueryValue = boolean | number | string | null | undefined;
/** A body sent as it is (uploads). Named here so no DOM types are needed. */
type RawBody = ArrayBuffer | Blob | FormData | ReadableStream | string;

interface RawRequest extends RequestOptions {
	body?: unknown;
	params?: Record<string, string>;
	query?: Record<string, QueryValue | QueryValue[]>;
}

interface SendRequest extends RawRequest {
	rawBody?: RawBody;
	/** Sends or fetches a file: takes as long as it needs, unless `timeoutMs` is set. */
	transfer?: boolean;
}

/** Time limit of one attempt. */
interface Limit {
	/** Null for no limit. */
	ms: number | null;
	/** The limit ends when the answer starts, not when its body was read. */
	untilAnswer: boolean;
}

function env(name: string): string | undefined {
	const scope = globalThis as {
		process?: { env?: Record<string, string | undefined> };
	};
	const value = scope.process?.env?.[name];
	return value === "" ? undefined : value;
}

function resolveBaseUrl(options: AlchemyOptions): string {
	const raw = (options.baseUrl ?? env(BASE_URL_ENV) ?? "").trim();
	if (raw === "") {
		throw new AlchemyError(
			`Set ${BASE_URL_ENV} or pass baseUrl: the address of your Alchemy API`
		);
	}
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new AlchemyError(`baseUrl is not a valid URL: ${raw}`);
	}
	const insecure = url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname);
	if (
		(url.protocol !== "https:" && url.protocol !== "http:") ||
		(insecure && !options.allowInsecureHttp)
	) {
		throw new AlchemyError(
			`baseUrl must use https (got ${url.protocol}//${url.host}); an API key must not travel unencrypted`
		);
	}
	return url.origin + url.pathname.replace(TRAILING_SLASHES, "");
}

/** The transport: URL building, auth, time limits, retries and errors. */
export class HttpClient {
	readonly baseUrl: string;
	readonly #apiKey: string | undefined;
	readonly #fetch: typeof globalThis.fetch;
	readonly #maxRetries: number;
	readonly #timeoutMs: number | undefined;
	readonly #userAgent: string;

	constructor(options: AlchemyOptions = {}) {
		this.baseUrl = resolveBaseUrl(options);
		this.#apiKey = options.apiKey ?? env(API_KEY_ENV);
		this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
		this.#maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
		this.#timeoutMs = options.timeoutMs;
		this.#userAgent = [`alchemy-sdk/${VERSION}`, options.userAgent]
			.filter(Boolean)
			.join(" ");
	}

	/** Whether requests carry an API key (public routes work without one). */
	get authenticated(): boolean {
		return this.#apiKey !== undefined;
	}

	/** What `JSON.stringify` and loggers see: never the key. */
	toJSON(): { authenticated: boolean; baseUrl: string } {
		return { authenticated: this.authenticated, baseUrl: this.baseUrl };
	}

	/**
	 * Call any route of the API by its method and path template. Parameters,
	 * query, body and the answer are typed from the API contract.
	 *
	 * ```ts
	 * const { lines } = await client.request("get", "/api/servers/{id}/console", {
	 *   params: { id },
	 *   query: { lines: 50 },
	 * });
	 * ```
	 */
	request<P extends ApiPath, M extends HttpMethod>(
		method: M,
		path: P,
		...args: CallArgs<Operation<P, M>>
	): Promise<ResponseOf<Operation<P, M>>> {
		return this.json(method, path, (args[0] ?? {}) as RawRequest) as Promise<
			ResponseOf<Operation<P, M>>
		>;
	}

	/**
	 * {@link request} without the types, for routes newer than this SDK. A
	 * change that outlives its request is followed until it ends, unless the
	 * caller sends a capabilities header of their own.
	 */
	async json(
		method: HttpMethod | Uppercase<HttpMethod>,
		path: string,
		request: RawRequest = {}
	): Promise<unknown> {
		const verb = method.toUpperCase();
		const follows =
			verb !== "GET" && !new Headers(request.headers).has(CAPABILITIES_HEADER);
		const response = await this.send(
			method,
			path,
			follows
				? {
						...request,
						headers: {
							...request.headers,
							[CAPABILITIES_HEADER]: `${CAPABILITIES},${LONG_TASKS_CAPABILITY}`,
						},
					}
				: request
		);
		if (response.status >= 300 || response.type === "opaqueredirect") {
			// Never followed: a redirect could carry the key to another host.
			throw new AlchemyError(
				`${verb} ${path} was redirected; check baseUrl (${this.baseUrl})`
			);
		}
		const label = `${verb} ${path}`;
		const answer = this.#parse(await response.text(), label);
		const task = follows ? startedTask(response.status, answer) : null;
		if (!task) {
			return answer;
		}
		const { signal } = request;
		const end = await followTask({
			label,
			read: () =>
				this.json("get", TASKS_PATH, {
					params: { id: task.serverId },
					query: { task: task.id },
					signal,
				}),
			signal,
			taskId: task.id,
		});
		if (end.status >= 400) {
			const failed = new Response(end.body, { status: end.status });
			throw await toApiError(failed, verb, path);
		}
		return this.#parse(end.body, label);
	}

	/** The JSON of an answer; undefined for an empty one. */
	#parse(text: string, label: string): unknown {
		if (text === "") {
			return;
		}
		try {
			return JSON.parse(text);
		} catch {
			throw new AlchemyError(
				`${label} did not answer with JSON; check baseUrl (${this.baseUrl})`
			);
		}
	}

	/**
	 * Send a request and return the raw `Response` of a 2xx or 3xx answer.
	 * `path` is always relative to `baseUrl`, so the API key never goes to
	 * another host. Redirects are not followed.
	 */
	async send(
		method: string,
		path: string,
		request: SendRequest = {}
	): Promise<Response> {
		const verb = method.toUpperCase();
		const url = this.url(path, request.params, request.query);
		const headers = new Headers(request.headers);
		headers.set("User-Agent", this.#userAgent);
		if (!headers.has(CAPABILITIES_HEADER)) {
			headers.set(CAPABILITIES_HEADER, CAPABILITIES);
		}
		if (this.#apiKey !== undefined) {
			headers.set("Authorization", `Bearer ${this.#apiKey}`);
		}
		let body: RawBody | undefined = request.rawBody;
		if (request.body !== undefined) {
			headers.set("Content-Type", "application/json");
			body = JSON.stringify(request.body);
		}
		const limit = this.#limit(verb, request);
		for (let attempt = 0; ; attempt += 1) {
			const canRetry = attempt < this.#maxRetries;
			const outcome = await this.#attempt(url, {
				body,
				headers,
				limit,
				method: verb,
				path,
				signal: request.signal,
			});
			if (outcome instanceof Response && outcome.status < 400) {
				return outcome;
			}
			const failure =
				outcome instanceof Response
					? await toApiError(outcome, verb, path)
					: outcome;
			const wait = retryDelayMs(failure, verb, attempt);
			if (wait === null || !canRetry) {
				throw failure;
			}
			await sleep(wait, request.signal);
		}
	}

	#limit(verb: string, { timeoutMs, transfer }: SendRequest): Limit {
		if (timeoutMs !== undefined) {
			return { ms: timeoutMs, untilAnswer: false };
		}
		const read = verb === "GET";
		if (transfer && !read) {
			return { ms: null, untilAnswer: false };
		}
		return {
			ms: this.#timeoutMs ?? (read ? READ_TIMEOUT_MS : CHANGE_TIMEOUT_MS),
			untilAnswer: transfer === true,
		};
	}

	/** One attempt: the answer, or the error of a request that got none. */
	async #attempt(
		url: string,
		input: {
			body: RawBody | undefined;
			headers: Headers;
			limit: Limit;
			method: string;
			path: string;
			signal: AbortSignal | undefined;
		}
	): Promise<Response | ConnectionError | TimeoutError> {
		const { ms, untilAnswer } = input.limit;
		const signals = input.signal ? [input.signal] : [];
		let timer: ReturnType<typeof setTimeout> | undefined;
		if (ms !== null && untilAnswer) {
			const unanswered = new AbortController();
			timer = setTimeout(
				() => unanswered.abort(new DOMException("Timed out", "TimeoutError")),
				ms
			);
			signals.push(unanswered.signal);
		} else if (ms !== null) {
			signals.push(AbortSignal.timeout(ms));
		}
		try {
			return await this.#fetch(url, {
				body: input.body,
				headers: input.headers,
				method: input.method,
				redirect: "manual",
				signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
			});
		} catch (error) {
			if (input.signal?.aborted) {
				throw error;
			}
			const label = `${input.method} ${input.path}`;
			return error instanceof Error && error.name === "TimeoutError"
				? new TimeoutError(`${label} timed out after ${ms} ms`)
				: new ConnectionError(`${label} failed: ${describe(error)}`, {
						cause: error,
					});
		} finally {
			clearTimeout(timer);
		}
	}

	/** The absolute URL of a path template with its parameters filled in. */
	url(
		path: string,
		params: Record<string, string> = {},
		query: Record<string, QueryValue | QueryValue[]> = {}
	): string {
		if (!path.startsWith("/") || path.startsWith("//")) {
			throw new AlchemyError(`Path must start with one "/": ${path}`);
		}
		const filled = path.replace(PATH_PARAM, (_, name: string) => {
			const value = params[name];
			if (value === undefined || value === "") {
				throw new AlchemyError(`Missing path parameter "${name}" for ${path}`);
			}
			return encodeURIComponent(value);
		});
		const search = new URLSearchParams();
		for (const [key, value] of Object.entries(query)) {
			for (const item of Array.isArray(value) ? value : [value]) {
				if (item !== undefined && item !== null) {
					search.append(key, String(item));
				}
			}
		}
		const suffix = search.size > 0 ? `?${search}` : "";
		return this.baseUrl + filled + suffix;
	}
}

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function backoffMs(attempt: number): number {
	return BACKOFF_BASE_MS * 2 ** attempt * (0.5 + Math.random() / 2);
}

/** How long to wait before retrying `failure`, or null to give up. */
function retryDelayMs(
	failure: ApiError | ConnectionError | TimeoutError,
	verb: string,
	attempt: number
): number | null {
	if (!(failure instanceof ApiError)) {
		// No answer at all: only a read is safe to repeat.
		return verb === "GET" ? backoffMs(attempt) : null;
	}
	if (failure.status === 429) {
		// The API refused before doing anything, so any method is safe to repeat.
		const seconds = failure.retryAfterSeconds ?? 1;
		return seconds <= MAX_RETRY_AFTER_SECONDS ? seconds * 1000 : null;
	}
	const transient =
		TRANSIENT_STATUS.has(failure.status) && !NOT_TRANSIENT.has(failure.code);
	if (!(transient && verb === "GET")) {
		return null;
	}
	const asked = failure.retryAfterSeconds ?? 0;
	return asked <= MAX_RETRY_AFTER_SECONDS
		? Math.max(backoffMs(attempt), asked * 1000)
		: null;
}
