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
