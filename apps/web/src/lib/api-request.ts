import {
	type ApiError,
	CLIENT_CAPABILITIES_HEADER,
	CLIENT_CAPABILITIES_QUERY,
	formatClientCapabilities,
} from "@alchemy/shared/api";

export const SERVER_URL =
	process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:3000";

/** v5: tells the API this client parses every v5 value (`colossus`, …). */
export const CLIENT_CAPABILITIES = formatClientCapabilities();

export class ApiRequestError extends Error {
	readonly status: number;
	readonly code: string;
	readonly details: unknown;

	constructor(
		status: number,
		code: string,
		message: string,
		details?: unknown
	) {
		super(message);
		this.status = status;
		this.code = code;
		this.details = details;
	}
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

export async function request<T>(
	method: string,
	path: string,
	body?: Json,
	init?: RequestInit
): Promise<T> {
	const target = apiRequestTarget(method, path);
	const res = await fetch(target.url, {
		body: body ? JSON.stringify(body) : undefined,
		credentials: "include",
		method,
		...init,
		headers: {
			...target.headers,
			...(body ? { "Content-Type": "application/json" } : {}),
			...(init?.headers as Record<string, string> | undefined),
		},
	});
	if (!res.ok) {
		let payload: ApiError | undefined;
		try {
			payload = (await res.json()) as ApiError;
		} catch {
			// non-JSON error body
		}
		throw new ApiRequestError(
			res.status,
			payload?.error.code ?? "http_error",
			payload?.error.message ?? `${res.status} ${res.statusText}`,
			payload?.error.details
		);
	}
	if (res.status === 204) {
		return undefined as T;
	}
	return (await res.json()) as T;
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
