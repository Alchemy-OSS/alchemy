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
	/** Path from `/subscriptions/...` on. */
	path: string;
	/** Extra query parameters. */
	query?: Record<string, string>;
}

/**
 * One ARM call, waited for until any long-running operation it started
 * has finished. Resolves the final resource for GET, PUT and PATCH, null
 * for a 404 with `notFoundOk`, and null for actions without a body.
 */
export interface ArmClient {
	call: <T = unknown>(request: ArmRequest) => Promise<T | null>;
}

/** An ARM error, with Azure's code (`QuotaExceeded`, `SkuNotAvailable`, ...). */
export class ArmError extends Error {
	readonly code: string;
	readonly status: number;

	constructor(status: number, code: string, message: string) {
		super(`Azure ${status} ${code}: ${message}`);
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
	signal?: AbortSignal;
	sleep?: (ms: number) => Promise<void>;
}

/** Throttled (429) and server errors (5xx) are retried this many times. */
const MAX_RETRIES = 5;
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

/** An ARM client of one service principal. */
export function createArmClient(options: ArmClientOptions): ArmClient {
	const doFetch = options.fetch ?? fetch;
	const wait = options.sleep ?? defaultSleep;
	const timeoutMs = options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
	const armBase = options.baseUrl ?? ARM_BASE_URL;
	const loginBase = options.baseUrl ?? LOGIN_BASE_URL;
	let token: Token | null = null;

	async function bearer(): Promise<string> {
		if (token && token.expiresAt - TOKEN_MARGIN_MS > Date.now()) {
			return token.value;
		}
		const response = await doFetch(
			`${loginBase}/${encodeURIComponent(options.tenantId)}/oauth2/v2.0/token`,
			{
				body: new URLSearchParams({
					client_id: options.clientId,
					client_secret: options.clientSecret,
					grant_type: "client_credentials",
					scope: ARM_SCOPE,
				}),
				method: "POST",
				signal: options.signal,
			}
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

	/** One HTTP request with the token; 429 and 5xx retried. */
	async function send(
		url: string,
		method: ArmMethod,
		body?: unknown
	): Promise<Response> {
		for (let attempt = 0; ; attempt += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: a retry waits for the attempt before it
			const response = await doFetch(url, {
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: {
					authorization: `Bearer ${await bearer()}`,
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				method,
				signal: options.signal,
			});
			const retryable = response.status === 429 || response.status >= 500;
			if (!retryable || attempt >= MAX_RETRIES) {
				return response;
			}
			await response.body?.cancel();
			await wait(retryAfterMs(response, MIN_POLL_MS * 2 ** attempt));
		}
	}

	/**
	 * One poll of a long-running operation: true once it has finished,
	 * false while it runs; throws when it failed.
	 */
	async function pollDone(poll: Response, asyncUrl: boolean): Promise<boolean> {
		if (poll.status >= 400) {
			throw await errorOf(poll);
		}
		if (!asyncUrl) {
			// `Location` polling: 202 while running, 200 / 204 when done.
			await poll.body?.cancel();
			return poll.status !== 202;
		}
		const state = (await poll.json()) as {
			error?: { code?: string; message?: string };
			status?: string;
		};
		const status = (state.status ?? "").toLowerCase();
		if (!ASYNC_DONE.has(status)) {
			return false;
		}
		if (status !== "succeeded") {
			throw new ArmError(
				409,
				state.error?.code ?? `Operation${state.status}`,
				state.error?.message ?? `operation ${status}`
			);
		}
		return true;
	}

	/** Wait for the operation an answer started (`Azure-AsyncOperation`, else `Location`). */
	async function settle(response: Response): Promise<void> {
		const asyncUrl = response.headers.get("azure-asyncoperation");
		const pollUrl = asyncUrl ?? response.headers.get("location");
		if (!pollUrl) {
			return;
		}
		// The bearer token goes only to ARM itself, never to another host.
		if (!pollUrl.startsWith(`${armBase}/`)) {
			throw new ArmError(
				502,
				"UnexpectedOperationHost",
				"operation status URL is not on the ARM host"
			);
		}
		const deadline = Date.now() + timeoutMs;
		let delay = retryAfterMs(response, MIN_POLL_MS);
		for (;;) {
			if (Date.now() > deadline) {
				throw new ArmError(504, "OperationTimeout", "operation did not finish");
			}
			// biome-ignore lint/performance/noAwaitInLoops: polling is sequential by nature
			await wait(delay);
			const poll = await send(pollUrl, "GET");
			if (await pollDone(poll, asyncUrl !== null)) {
				return;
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
		error.message = scrub(error.message);
		error.stack = scrub(error.stack);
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
			await settle(response);
			const updated = request.method === "PUT" || request.method === "PATCH";
			return updated
				? await callOnce<T>({
						apiVersion: request.apiVersion,
						method: "GET",
						path: request.path,
					})
				: null;
		}
		const text = response.status === 204 ? "" : await response.text();
		return text ? (JSON.parse(text) as T) : null;
	}

	return { call };
}
