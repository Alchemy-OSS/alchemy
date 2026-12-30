import {
	CLIENT_CAPABILITIES_HEADER,
	CLIENT_CAPABILITIES_QUERY,
	formatClientCapabilities,
} from "@alchemy/shared/client-capabilities";
import {
	clientApiError,
	NETWORK_ERROR_CODE,
	NETWORK_ERROR_TEXT,
} from "@alchemy/shared/client-errors";
import {
	followLongTask,
	type LongTask,
	type LongTaskStarted,
	longTasksPath,
	startedLongTask,
} from "@alchemy/shared/long-tasks";
import { REQUEST_ID_HEADER } from "@alchemy/shared/tracing";

import { confirmedAfter } from "./confirm-identity";
import { dropEarlyResponses, takeEarlyResponse } from "./early-responses";
import { recordApiFailure } from "./error-report";
import { noteFollowedTask } from "./followed-tasks";

export const SERVER_URL =
	process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:3000";

/** v5: tells the API this client parses every v5 value (`colossus`, …). */
export const CLIENT_CAPABILITIES = formatClientCapabilities();

export class ApiRequestError extends Error {
	readonly status: number;
	readonly code: string;
	readonly details: unknown;
	/** `x-request-id` of the answer: finds the API log lines of this call. */
	requestId?: string;

	constructor(
		status: number,
		code: string,
		message: string,
		details?: unknown,
		options?: ErrorOptions
	) {
		super(message, options);
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

/**
 * The error of a non-2xx answer with body `text`: an `ApiError` keeps its
 * code, `starts_paused` shows the pause sentence, and any other body (an
 * HTML page from Cloudflare or a proxy) shows a plain sentence, never the
 * page (`@alchemy/shared/client-errors`).
 */
export function apiErrorFromBody(
	status: number,
	text: string
): ApiRequestError {
	const { code, details, message } = clientApiError(text);
	return new ApiRequestError(status, code, message, details);
}

/**
 * The error of a request that never got an answer (offline, DNS, or an edge
 * page without CORS headers). `cause` keeps what `fetch` threw.
 */
function networkError(cause: unknown): ApiRequestError {
	return new ApiRequestError(
		0,
		NETWORK_ERROR_CODE,
		NETWORK_ERROR_TEXT,
		undefined,
		{ cause }
	);
}

export type Json = Record<string, unknown> | unknown[];

/**
 * Where a request goes and how it states the client capabilities. Reads put
 * them in the URL (`?caps=`): a custom header would make the browser send a
 * CORS preflight, one extra round trip to the API, before every GET. Writes
 * keep the header, their JSON body needs a preflight either way.
 */
export function apiRequestTarget(
	method: string,
	path: string
): { headers: Record<string, string>; url: string } {
	if (method === "GET") {
		const separator = path.includes("?") ? "&" : "?";
		return {
			headers: {},
			url: `${SERVER_URL}/api${path}${separator}${CLIENT_CAPABILITIES_QUERY}=${encodeURIComponent(CLIENT_CAPABILITIES)}`,
		};
	}
	return {
		headers: { [CLIENT_CAPABILITIES_HEADER]: CLIENT_CAPABILITIES },
		url: `${SERVER_URL}/api${path}`,
	};
}

/**
 * The address of a request the page does not send itself: a download, an
 * upload with progress, the assistant's stream. It names the capabilities in
 * the URL too. Without them the API takes the page for an older client and
 * answers 404 for servers of the games such a client does not know (#151).
 */
export function apiAddress(path: string): string {
	return apiRequestTarget("GET", path).url;
}

/** Answers that no later reading can change: signed out, no access, gone. */
const FINAL_STATUSES = new Set([401, 403, 404]);

/**
 * The end of work the API goes on with after a `202` (#150): what the
 * request would have answered, however long it takes.
 */
async function longTaskAnswer<T>(
	{ id, serverId }: LongTaskStarted["longTask"],
	signal?: AbortSignal | null
): Promise<T> {
	noteFollowedTask(id);
	const { body, status } = await followLongTask({
		isFinal: (error) =>
			error instanceof ApiRequestError && FINAL_STATUSES.has(error.status),
		read: () => send<{ tasks: LongTask[] }>("GET", longTasksPath(serverId, id)),
		signal,
		taskId: id,
	});
	if (status >= 400) {
		throw apiErrorFromBody(status, body);
	}
	return (body ? JSON.parse(body) : undefined) as T;
}

async function send<T>(
	method: string,
	path: string,
	body?: Json,
	init?: RequestInit
): Promise<T> {
	const target = apiRequestTarget(method, path);
	if (method !== "GET") {
		// What the page asked for before this change may be out of date.
		dropEarlyResponses();
	}
	let res: Response;
	try {
		const early =
			method === "GET" && !init ? await takeEarlyResponse(target.url) : null;
		res =
			early ??
			(await fetch(target.url, {
				body: body ? JSON.stringify(body) : undefined,
				credentials: "include",
				method,
				...init,
				headers: {
					...target.headers,
					...(body ? { "Content-Type": "application/json" } : {}),
					...(init?.headers as Record<string, string> | undefined),
				},
			}));
	} catch (error) {
		// A canceled query stays a cancel; anything else never got an answer
		// (offline, DNS, or an edge page without CORS headers).
		if (error instanceof Error && error.name === "AbortError") {
			throw error;
		}
		throw networkError(error);
	}
	if (!res.ok) {
		const error = apiErrorFromBody(
			res.status,
			await res.text().catch(() => "")
		);
		const requestId = res.headers.get(REQUEST_ID_HEADER);
		if (requestId) {
			error.requestId = requestId;
			recordApiFailure({
				message: error.message,
				requestId,
				status: res.status,
			});
		}
		throw error;
	}
	if (res.status === 204) {
		return undefined as T;
	}
	const answer = await res.json();
	const task = startedLongTask(res.status, answer);
	return task ? await longTaskAnswer<T>(task, init?.signal) : (answer as T);
}

/**
 * One API call. A change an admin has to confirm first opens the "Confirm
 * it's you" dialog and is sent once more after it (#119); reads never do.
 */
export async function request<T>(
	method: string,
	path: string,
	body?: Json,
	init?: RequestInit
): Promise<T> {
	try {
		return await send<T>(method, path, body, init);
	} catch (error) {
		if (
			method !== "GET" &&
			error instanceof ApiRequestError &&
			(await confirmedAfter(error))
		) {
			return await send<T>(method, path, body, init);
		}
		throw error;
	}
}

export function queryString(
	values: Record<string, string | number | boolean | undefined>
): string {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(values)) {
		if (value !== undefined && value !== "") {
			params.set(key, String(value));
		}
	}
	const qs = params.toString();
	return qs ? `?${qs}` : "";
}
