import { ApiError } from "./errors";

function retryAfterSeconds(response: Response): number | null {
	const header = response.headers.get("retry-after");
	if (!header) {
		return null;
	}
	const seconds = Number(header);
	if (Number.isFinite(seconds)) {
		return Math.max(0, seconds);
	}
	const date = Date.parse(header);
	return Number.isNaN(date) ? null : Math.max(0, (date - Date.now()) / 1000);
}

/** The error of an answer with a failed status, from the body the API sent. */
export async function toApiError(
	response: Response,
	method: string,
	path: string
): Promise<ApiError> {
	let code = "http_error";
	let message = `Request failed with status ${response.status}`;
	let details: unknown;
	try {
		const parsed = (await response.json()) as {
			error?: { code?: unknown; details?: unknown; message?: unknown };
		};
		const error = parsed.error ?? {};
		if (typeof error.code === "string") {
			({ code } = error);
		}
		if (typeof error.message === "string") {
			({ message } = error);
		}
		({ details } = error);
	} catch {
		// Not the API's error body (a proxy page, an empty answer).
	}
	return new ApiError({
		code,
		details,
		message,
		method,
		path,
		retryAfterSeconds: retryAfterSeconds(response),
		status: response.status,
	});
}
