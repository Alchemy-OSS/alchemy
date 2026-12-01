import { ApiRequestError } from "@/lib/api";

export function errorMessage(
	error: unknown,
	fallback = "Something went wrong"
): string {
	if (error instanceof ApiRequestError || error instanceof Error) {
		return error.message || fallback;
	}
	return fallback;
}

export function isUnauthorized(error: unknown): boolean {
	return error instanceof ApiRequestError && error.status === 401;
}

/** The control plane does not have the route yet (older API). */
export function isUnsupportedRoute(error: unknown): boolean {
	return (
		error instanceof ApiRequestError &&
		(error.status === 404 || error.status === 501)
	);
}
