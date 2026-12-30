import { ApiRequestError } from "@/lib/api-request";

/**
 * What an account page shows for its query (#220, #223): the data once there
 * is some, also when a later read failed; `unsupported` when the API does not
 * have the route (404); `error` for every other failure of the first read.
 */
export type AccountLoad = "error" | "loading" | "ready" | "unsupported";

export function accountLoad(query: {
	data: unknown;
	error: unknown;
}): AccountLoad {
	if (query.data !== undefined) {
		return "ready";
	}
	if (!query.error) {
		return "loading";
	}
	return query.error instanceof ApiRequestError && query.error.status === 404
		? "unsupported"
		: "error";
}

/**
 * Whether a settings card has nothing to show but the failure and "Try
 * again" (#269). Settings that were loaded stay when a later read fails.
 */
export function firstLoadFailed(query: {
	data: unknown;
	error: unknown;
}): boolean {
	const load = accountLoad(query);
	return load === "error" || load === "unsupported";
}
