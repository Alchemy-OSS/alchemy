/**
 * Azure Resource Manager over plain HTTPS (no SDK): a client-credentials
 * token of the service principal, JSON requests against
 * `management.azure.com`, and the wait for long-running operations
 * (`Azure-AsyncOperation` / `Location`). This is the boundary the Azure
 * tests fake ({@link ArmClient}); the token never leaves this module and
 * never appears in an error. Shared by the API (`apps/server`, Azure nodes
 * and complimentary servers) and the `Azure.VirtualMachine` resource.
 */

const defaultSleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

export const ARM_BASE_URL = "https://management.azure.com";
export const LOGIN_BASE_URL = "https://login.microsoftonline.com";
const ARM_SCOPE = "https://management.azure.com/.default";

export type ArmMethod = "DELETE" | "GET" | "PATCH" | "POST" | "PUT";

export interface ArmRequest {
	/** Resource API version (`?api-version=`). */
	apiVersion: string;
	body?: unknown;
	method: ArmMethod;
	/** 404 answers null instead of throwing (reads and deletes of what may be gone). */
	notFoundOk?: boolean;
	/** Give up waiting for the operation this call starts after this long (default: the client's). */
	operationTimeoutMs?: number;
	/** Path from `/subscriptions/...` on. */
	path: string;
	/** Extra query parameters. */
	query?: Record<string, string>;
}

/**
 * One ARM call, waited for until any long-running operation it started
 * has finished. Resolves the final resource for GET, PUT and PATCH, null
 * for a 404 with `notFoundOk`, and an action's output (Run Command), null
 * for actions without one.
 */
export interface ArmClient {
	call: <T = unknown>(request: ArmRequest) => Promise<T | null>;
}

/** An ARM error, with Azure's code (`QuotaExceeded`, `SkuNotAvailable`, ...). */
export class ArmError extends Error {
	readonly code: string;
	readonly status: number;

	constructor(
		status: number,
		code: string,
		message: string,
		options?: ErrorOptions
	) {
		super(`Azure ${status} ${code}: ${message}`, options);
		this.name = "ArmError";
		this.code = code;
		this.status = status;
	}
}

export interface ArmCredentials {
	clientId: string;
	clientSecret: string;
	tenantId: string;
}

export interface ArmClientOptions extends ArmCredentials {
	/**
	 * Where ARM and Entra answer instead of Azure: only the dev fake
	 * (`AZURE_DEV_ARM_URL` with `AZURE_DEV_FAKE=1`, refused in production
	 * by the config).
	 */
	baseUrl?: string;
	fetch?: typeof fetch;
	/** Give up waiting for one long-running operation after this long. */
	operationTimeoutMs?: number;
	/** Abort one ARM request after this long (default 30 s). */
	requestTimeoutMs?: number;
	/** The caller's signal: an abort stops the call at once, never retried. */
	signal?: AbortSignal;
	sleep?: (ms: number) => Promise<void>;
	/** Abort the token request to Entra after this long (default 15 s). */
	tokenTimeoutMs?: number;
}

/**
 * Failed requests are tried again this many times. GET, PUT and DELETE
 * (idempotent in ARM) on 429, 5xx, a network error or a timeout; POST and
 * PATCH only on 429, which ARM's throttling answers before the request is
 * processed: a 5xx or a timeout may come after an action already ran.
 */
const MAX_RETRIES = 5;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_TOKEN_TIMEOUT_MS = 15_000;
const IDEMPOTENT: ReadonlySet<ArmMethod> = new Set(["DELETE", "GET", "PUT"]);
const DEFAULT_OPERATION_TIMEOUT_MS = 20 * 60_000;
const MIN_POLL_MS = 2000;
const MAX_POLL_MS = 30_000;
/** What stands in for a secret in an error. */
export const REDACTED = "[redacted]";
/** Renew the token this long before it expires. */
const TOKEN_MARGIN_MS = 5 * 60_000;

interface Token {
	expiresAt: number;
	value: string;
}

/** `Retry-After` (seconds) within the poll bounds; `fallback` when absent. */
function retryAfterMs(response: Response, fallback: number): number {
	const seconds = Number(response.headers.get("retry-after"));
	const ms =
		Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : fallback;
	return Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, ms));
}

async function errorOf(response: Response): Promise<ArmError> {
	const text = await response.text().catch(() => "");
	let code = "Unknown";
	let message = text.slice(0, 500) || response.statusText;
	try {
		const parsed = JSON.parse(text) as {
			error?: { code?: string; message?: string };
		};
		code = parsed.error?.code ?? code;
		message = parsed.error?.message ?? message;
	} catch {
		// Not JSON: keep the text.
	}
	return new ArmError(response.status, code, message);
}

const ASYNC_DONE = new Set(["succeeded", "failed", "canceled"]);

/** The JSON of a finished operation's answer; null when it has none. */
async function jsonOrNull(response: Response): Promise<unknown> {
	const text = await response.text().catch(() => "");
	try {
		return text ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

/** A timeout of its own combined with the caller's signal, if any. */
function deadlineSignal(
	timeoutMs: number,
	caller: AbortSignal | undefined
): { signal: AbortSignal; timeout: AbortSignal } {
	const timeout = AbortSignal.timeout(timeoutMs);
	return {
		signal: caller ? AbortSignal.any([caller, timeout]) : timeout,
		timeout,
	};
}

/**
 * One fetch under a deadline. The caller's abort is thrown as is; the
 * deadline becomes an {@link ArmError} 504 `RequestTimeout`.
 */
async function fetchWithin(
	doFetch: typeof fetch,
	url: string,
	init: RequestInit,
	timeoutMs: number,
	caller: AbortSignal | undefined,
	what: string
): Promise<Response> {
	caller?.throwIfAborted();
	const { signal, timeout } = deadlineSignal(timeoutMs, caller);
	const outcome: unknown = await doFetch(url, { ...init, signal }).catch(
		(error: unknown) => error
	);
	if (outcome instanceof Response) {
		return outcome;
	}
	if (timeout.aborted && !caller?.aborted) {
		throw new ArmError(
			504,
			"RequestTimeout",
			`${what} did not answer within ${timeoutMs} ms`,
			{ cause: outcome }
		);
	}
	throw outcome;
}

/** Whether a failed attempt may be sent again (see {@link MAX_RETRIES}). */
function mayRetry(
	method: ArmMethod,
	outcome: unknown,
	caller: AbortSignal | undefined
): boolean {
	if (caller?.aborted) {
		return false;
	}
	if (outcome instanceof Response) {
		if (outcome.status === 429) {
			return true;
		}
		return IDEMPOTENT.has(method) && outcome.status >= 500;
	}
	// A network error or a timeout: the request may have been processed.
	return IDEMPOTENT.has(method);
}

/** An ARM client of one service principal. */
export function createArmClient(options: ArmClientOptions): ArmClient {
	const doFetch = options.fetch ?? fetch;
	const wait = options.sleep ?? defaultSleep;
	const timeoutMs = options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
	const requestTimeoutMs =
		options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
	const armBase = options.baseUrl ?? ARM_BASE_URL;
	const loginBase = options.baseUrl ?? LOGIN_BASE_URL;
	let token: Token | null = null;

	async function bearer(): Promise<string> {
		if (token && token.expiresAt - TOKEN_MARGIN_MS > Date.now()) {
			return token.value;
		}
		const response = await fetchWithin(
			doFetch,
			`${loginBase}/${encodeURIComponent(options.tenantId)}/oauth2/v2.0/token`,
			{
				body: new URLSearchParams({
					client_id: options.clientId,
					client_secret: options.clientSecret,
					grant_type: "client_credentials",
					scope: ARM_SCOPE,
				}),
				method: "POST",
			},
			options.tokenTimeoutMs ?? DEFAULT_TOKEN_TIMEOUT_MS,
			options.signal,
			"Entra sign-in"
		);
		if (!response.ok) {
			const error = await errorOf(response);
			// Entra answers `error` / `error_description`, not ARM's shape.
			throw new ArmError(
				response.status,
				"AuthenticationFailed",
				`the service principal could not sign in (${error.code})`
			);
		}
		const body = (await response.json()) as {
			access_token?: string;
			expires_in?: number;
		};
		if (!body.access_token) {
			throw new ArmError(500, "AuthenticationFailed", "no access token");
		}
		token = {
			expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
			value: body.access_token,
		};
		return token.value;
	}

	/** One try with the token, under {@link requestTimeoutMs}. */
	async function attemptOnce(
		url: string,
		method: ArmMethod,
		body: unknown,
		bearerToken: string
	): Promise<Response> {
		const authorization = `Bearer ${bearerToken}`;
		return await fetchWithin(
			doFetch,
			url,
			{
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: {
					authorization,
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				method,
			},
			requestTimeoutMs,
			options.signal,
			`Azure ${method}`
		);
	}

	/** One HTTP request, retried as {@link MAX_RETRIES} says. */
	async function send(
		url: string,
		method: ArmMethod,
		body?: unknown
	): Promise<Response> {
		for (let attempt = 0; ; attempt += 1) {
			// A failed sign-in is not retried: it throws out of here.
			// biome-ignore lint/performance/noAwaitInLoops: a retry waits for the attempt before it
			const bearerToken = await bearer();
			const outcome: unknown = await attemptOnce(
				url,
				method,
				body,
				bearerToken
			).catch((error: unknown) => error);
			const retry =
				attempt < MAX_RETRIES && mayRetry(method, outcome, options.signal);
			if (!retry) {
				if (outcome instanceof Response) {
					return outcome;
				}
				throw outcome;
			}
			let delay = Math.min(MAX_POLL_MS, MIN_POLL_MS * 2 ** attempt);
			if (outcome instanceof Response) {
				await outcome.body?.cancel();
				delay = retryAfterMs(outcome, MIN_POLL_MS * 2 ** attempt);
			}
			await wait(delay);
		}
	}

	/**
	 * One poll of a long-running operation: its output (null for most) once
	 * it has finished, null while it runs; throws when it failed.
	 */
	async function pollDone(
		poll: Response,
		asyncUrl: boolean
	): Promise<{ output: unknown } | null> {
		if (poll.status >= 400) {
			throw await errorOf(poll);
		}
		if (!asyncUrl) {
			// `Location` polling: 202 while running, 200 / 204 when done.
			if (poll.status === 202) {
				await poll.body?.cancel();
				return null;
			}
			return { output: await jsonOrNull(poll) };
		}
		const state = (await poll.json()) as {
			error?: { code?: string; message?: string };
			properties?: { output?: unknown };
			status?: string;
		};
		const status = (state.status ?? "").toLowerCase();
		if (!ASYNC_DONE.has(status)) {
			return null;
		}
		if (status !== "succeeded") {
			throw new ArmError(
				409,
				state.error?.code ?? `Operation${state.status}`,
				state.error?.message ?? `operation ${status}`
			);
		}
		return { output: state.properties?.output ?? null };
	}

	/**
	 * Wait for the operation an answer started (`Azure-AsyncOperation`, else
	 * `Location`), at most `waitMs`. Resolves its output, null for most.
	 */
	async function settle(response: Response, waitMs: number): Promise<unknown> {
		const asyncUrl = response.headers.get("azure-asyncoperation");
		const pollUrl = asyncUrl ?? response.headers.get("location");
		if (!pollUrl) {
			return null;
		}
		// The bearer token goes only to ARM itself, never to another host.
		if (!pollUrl.startsWith(`${armBase}/`)) {
			throw new ArmError(
				502,
				"UnexpectedOperationHost",
				"operation status URL is not on the ARM host"
			);
		}
		const deadline = Date.now() + waitMs;
		let delay = retryAfterMs(response, MIN_POLL_MS);
		for (;;) {
			if (Date.now() > deadline) {
				throw new ArmError(504, "OperationTimeout", "operation did not finish");
			}
			// biome-ignore lint/performance/noAwaitInLoops: polling is sequential by nature
			await wait(delay);
			const poll = await send(pollUrl, "GET");
			const done = await pollDone(poll, asyncUrl !== null);
			if (done) {
				return done.output;
			}
			delay = retryAfterMs(poll, delay);
		}
	}

	/** Whether an answer started an operation that must be waited for. */
	const isPending = (response: Response): boolean =>
		response.status === 202 ||
		response.headers.has("azure-asyncoperation") ||
		(response.status === 201 && response.headers.has("location"));

	/**
	 * The error without the client secret or a bearer token in its text
	 * (Azure echoes request details in some errors; job logs and node
	 * errors carry the message).
	 */
	function redacted(error: unknown): unknown {
		if (!(error instanceof Error)) {
			return error;
		}
		const secrets = [options.clientSecret, token?.value].filter(
			(value): value is string => Boolean(value && value.length >= 8)
		);
		const scrub = (text: string | undefined) =>
			secrets.reduce(
				(clean, secret) => clean.split(secret).join(REDACTED),
				text ?? ""
			);
		try {
			error.message = scrub(error.message);
			error.stack = scrub(error.stack);
		} catch {
			// A DOMException (the caller's abort) has a read-only message, and
			// carries no request details.
		}
		return error;
	}

	async function call<T>(request: ArmRequest): Promise<T | null> {
		try {
			return await callOnce<T>(request);
		} catch (error) {
			throw redacted(error);
		}
	}

	async function callOnce<T>(request: ArmRequest): Promise<T | null> {
		const query = new URLSearchParams({
			"api-version": request.apiVersion,
			...request.query,
		});
		const url = `${armBase}${request.path}?${query}`;
		const response = await send(url, request.method, request.body);
		if (response.status === 404 && request.notFoundOk) {
			await response.body?.cancel();
			return null;
		}
		if (response.status >= 400) {
			throw await errorOf(response);
		}
		if (isPending(response)) {
			await response.body?.cancel();
			const output = await settle(
				response,
				request.operationTimeoutMs ?? timeoutMs
			);
			const updated = request.method === "PUT" || request.method === "PATCH";
			return updated
				? await callOnce<T>({
						apiVersion: request.apiVersion,
						method: "GET",
						path: request.path,
					})
				: ((output ?? null) as T | null);
		}
		const text = response.status === 204 ? "" : await response.text();
		return text ? (JSON.parse(text) as T) : null;
	}

	return { call };
}
