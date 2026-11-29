/**
 * Typed errors of routes written as Effects, and the one mapper that turns
 * each into the `ApiHttpError` the API has always answered with. The
 * adapter (`./hono.ts`) throws that `ApiHttpError`, so `app.onError`
 * renders the same status, JSON body and `Retry-After` header as before.
 *
 * Pattern: `Schema.TaggedError` as in effect 4.0.6
 * `ai-docs/src/01_effect/04_errors/10_catch-tags.ts`.
 */
import { Effect, Schema } from "effect";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";

import {
	ApiHttpError,
	toApiHttpError as toLegacyApiHttpError,
	tooManyRequests,
} from "../lib/errors";
import { FeatureMissingError, RpcError } from "../tunnel/rpc";

const code = Schema.optional(Schema.String);
const details = Schema.optional(Schema.Unknown);

/** 400 `bad_request` (or `code`). */
export class ValidationError extends Schema.TaggedError<ValidationError>()(
	"ValidationError",
	{ code, details, message: Schema.String }
) {}

/** 401 `unauthorized` (or `code`). */
export class Unauthorized extends Schema.TaggedError<Unauthorized>()(
	"Unauthorized",
	{ code, details, message: Schema.String }
) {}

/** 402 `payment_required` (or `code`). */
export class PaymentRequired extends Schema.TaggedError<PaymentRequired>()(
	"PaymentRequired",
	{ code, details, message: Schema.String }
) {}

/** 403 `forbidden` (or `code`). */
export class Forbidden extends Schema.TaggedError<Forbidden>()("Forbidden", {
	code,
	details,
	message: Schema.String,
}) {}

/** 404 `not_found` (or `code`); 410 when `gone` (a link that expired). */
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
	code,
	details,
	gone: Schema.optional(Schema.Boolean),
	message: Schema.String,
}) {}

/** 409 `conflict` (or `code`, e.g. `agent_outdated`, `busy`). */
export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {
	code,
	details,
	message: Schema.String,
}) {}

/** 429 `rate_limited` with `Retry-After` (same body as `tooManyRequests`). */
export class RateLimited extends Schema.TaggedError<RateLimited>()(
	"RateLimited",
	{ retryAfterSeconds: Schema.Number }
) {}

/**
 * Anything else the API answers with a status of its own: agent RPC errors
 * (`rpcErrorToHttp`: 502, 503, 504, 507, and the 4xx ones), 503
 * `unavailable`, 413 `too_large`.
 */
export class UpstreamFailure extends Schema.TaggedError<UpstreamFailure>()(
	"UpstreamFailure",
	{
		code: Schema.String,
		details,
		message: Schema.String,
		status: Schema.Number,
	}
) {}

export type ApiFailure =
	| Conflict
	| Forbidden
	| NotFound
	| PaymentRequired
	| RateLimited
	| Unauthorized
	| UpstreamFailure
	| ValidationError;

const FAILURE_TAGS: ReadonlySet<string> = new Set([
	"Conflict",
	"Forbidden",
	"NotFound",
	"PaymentRequired",
	"RateLimited",
	"Unauthorized",
	"UpstreamFailure",
	"ValidationError",
]);

export function isApiFailure(value: unknown): value is ApiFailure {
	return (
		value instanceof Error &&
		FAILURE_TAGS.has((value as { _tag?: unknown })._tag as string)
	);
}

/** The one mapper: a typed failure as the `ApiHttpError` the API answers. */
export function failureToHttp(failure: ApiFailure): ApiHttpError {
	switch (failure._tag) {
		case "ValidationError":
			return new ApiHttpError(
				400,
				failure.code ?? "bad_request",
				failure.message,
				failure.details
			);
		case "Unauthorized":
			return new ApiHttpError(
				401,
				failure.code ?? "unauthorized",
				failure.message,
				failure.details
			);
		case "PaymentRequired":
			return new ApiHttpError(
				402,
				failure.code ?? "payment_required",
				failure.message,
				failure.details
			);
		case "Forbidden":
			return new ApiHttpError(
				403,
				failure.code ?? "forbidden",
				failure.message,
				failure.details
			);
		case "NotFound":
			return new ApiHttpError(
				failure.gone ? 410 : 404,
				failure.code ?? "not_found",
				failure.message,
				failure.details
			);
		case "Conflict":
			return new ApiHttpError(
				409,
				failure.code ?? "conflict",
				failure.message,
				failure.details
			);
		case "RateLimited":
			return tooManyRequests(failure.retryAfterSeconds);
		case "UpstreamFailure":
			return new ApiHttpError(
				failure.status as ContentfulStatusCode,
				failure.code,
				failure.message,
				failure.details
			);
		default:
			return failure satisfies never;
	}
}

/** Whether a 429 is exactly `tooManyRequests(n)` (else it stays generic). */
function standardRetryAfter(http: ApiHttpError): number | null {
	const seconds = (http.details as { retryAfterSeconds?: unknown } | undefined)
		?.retryAfterSeconds;
	if (typeof seconds !== "number") {
		return null;
	}
	const standard = tooManyRequests(seconds);
	return http.code === standard.code &&
		http.message === standard.message &&
		Object.keys(http.details as object).length === 1
		? seconds
		: null;
}

/**
 * An `ApiHttpError` as a typed failure. `failureToHttp(failureFromHttp(e))`
 * has the status, code, message and details of `e`.
 */
export function failureFromHttp(http: ApiHttpError): ApiFailure {
	const fields = {
		code: http.code,
		details: http.details,
		message: http.message,
	};
	switch (http.status) {
		case 400:
			return new ValidationError(fields);
		case 401:
			return new Unauthorized(fields);
		case 402:
			return new PaymentRequired(fields);
		case 403:
			return new Forbidden(fields);
		case 404:
			return new NotFound(fields);
		case 410:
			return new NotFound({ ...fields, gone: true });
		case 409:
			return new Conflict(fields);
		case 429: {
			const retryAfterSeconds = standardRetryAfter(http);
			if (retryAfterSeconds !== null) {
				return new RateLimited({ retryAfterSeconds });
			}
			break;
		}
		default:
			break;
	}
	return new UpstreamFailure({ ...fields, status: http.status });
}

/**
 * What the existing code throws, as a typed failure: `ApiHttpError`,
 * `RpcError`, `FeatureMissingError` and `ZodError` (mapped exactly like
 * `toApiHttpError` in `lib/errors.ts`). Null for anything else: a defect,
 * answered with the generic 500 and logged by `app.onError`.
 */
export function toApiFailure(error: unknown): ApiFailure | null {
	if (isApiFailure(error)) {
		return error;
	}
	if (
		error instanceof ApiHttpError ||
		error instanceof RpcError ||
		error instanceof FeatureMissingError ||
		error instanceof ZodError
	) {
		return failureFromHttp(toLegacyApiHttpError(error));
	}
	return null;
}

const failOrDie = (error: unknown): Effect.Effect<never, ApiFailure> => {
	const failure = toApiFailure(error);
	return failure ? Effect.fail(failure) : Effect.die(error);
};

/**
 * Run existing promise code (services, permission checks, model calls)
 * unchanged. Its HTTP errors become typed failures, anything else a defect.
 * `signal` aborts when the request's Effect is interrupted.
 */
export const attempt = <A>(
	evaluate: (signal: AbortSignal) => PromiseLike<A>
): Effect.Effect<A, ApiFailure> =>
	Effect.tryPromise({ catch: (error) => error, try: evaluate }).pipe(
		Effect.catch(failOrDie)
	);

/** {@link attempt} for synchronous code that throws. */
export const attemptSync = <A>(
	evaluate: () => A
): Effect.Effect<A, ApiFailure> =>
	Effect.try({ catch: (error) => error, try: evaluate }).pipe(
		Effect.catch(failOrDie)
	);
