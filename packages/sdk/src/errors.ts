/** Base class of every error this SDK throws. */
export class AlchemyError extends Error {
	override name = "AlchemyError";
}

/**
 * `code` of the 503 the API answers while starting servers is paused
 * (`SERVER_STARTS_PAUSED` on the API): create, start, restart, wake,
 * reinstall and redeploy are refused; stop, hibernate, files and backups
 * keep working.
 */
export const STARTS_PAUSED_CODE = "starts_paused";

/**
 * The API answered with a non-2xx status. `code` is the machine-readable
 * error code of the API (`not_found`, `rate_limited`, `agent_offline`, ...).
 */
export class ApiError extends AlchemyError {
	override name = "ApiError";
	readonly code: string;
	/** Extra data of some errors, such as `checkoutUrl` on `checkout_required`. */
	readonly details: unknown;
	readonly method: string;
	/** The path template of the request, for example `/api/servers/{id}`. */
	readonly path: string;
	/** Seconds the API asked to wait (`Retry-After`), on `rate_limited`. */
	readonly retryAfterSeconds: number | null;
	readonly status: number;

	constructor(input: {
		code: string;
		details?: unknown;
		message: string;
		method: string;
		path: string;
		retryAfterSeconds?: number | null;
		status: number;
	}) {
		super(`${input.message} (${input.status} ${input.code})`);
		this.code = input.code;
		this.details = input.details;
		this.method = input.method;
		this.path = input.path;
		this.retryAfterSeconds = input.retryAfterSeconds ?? null;
		this.status = input.status;
	}

	/** True when the server is asleep, still starting or unreachable. */
	get agentOffline(): boolean {
		return this.code === "agent_offline";
	}

	/** True when the API refused to start a server because starts are paused. */
	get startsPaused(): boolean {
		return this.code === STARTS_PAUSED_CODE;
	}
}

/** The request never got an answer: DNS, TLS, a dropped connection. */
export class ConnectionError extends AlchemyError {
	override name = "ConnectionError";
}

/** A request, or a `waitFor`, ran longer than its time limit. */
export class TimeoutError extends AlchemyError {
	override name = "TimeoutError";
}

/** A webhook delivery whose signature is missing, stale or wrong. */
export class WebhookVerificationError extends AlchemyError {
	override name = "WebhookVerificationError";
}

/** Whether `error` is an {@link ApiError}, optionally with one of `codes`. */
export function isApiError(
	error: unknown,
	...codes: string[]
): error is ApiError {
	return (
		error instanceof ApiError &&
		(codes.length === 0 || codes.includes(error.code))
	);
}

/**
 * The link an API error gives a person to act on: an approval or a
 * checkout page (`details.approvalUrl`, `details.checkoutUrl`). Only https
 * links are passed on; anything else is dropped.
 */
export function userLinkOf(details: unknown): string | undefined {
	if (typeof details !== "object" || details === null) {
		return undefined;
	}
	const { approvalUrl, checkoutUrl } = details as Record<string, unknown>;
	return [approvalUrl, checkoutUrl].find(
		(value): value is string =>
			typeof value === "string" && value.startsWith("https://")
	);
}
