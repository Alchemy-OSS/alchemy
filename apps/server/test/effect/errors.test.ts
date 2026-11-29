import { describe, expect, test } from "bun:test";
import { Effect, Exit } from "effect";
import { z } from "zod";

import {
	type ApiFailure,
	attempt,
	attemptSync,
	Conflict,
	Forbidden,
	failureFromHttp,
	failureToHttp,
	NotFound,
	PaymentRequired,
	RateLimited,
	toApiFailure,
	Unauthorized,
	UpstreamFailure,
	ValidationError,
} from "../../src/effect/errors";
import {
	ApiHttpError,
	agentOutdated,
	badRequest,
	conflict,
	errorBody,
	forbidden,
	notFound,
	paymentRequired,
	serviceUnavailable,
	tooManyRequests,
	unauthorized,
} from "../../src/lib/errors";
import { FeatureMissingError, RpcError } from "../../src/tunnel/rpc";

const shape = (http: ApiHttpError) => ({
	body: JSON.stringify(errorBody(http.code, http.message, http.details)),
	status: http.status,
});

describe("failureToHttp", () => {
	const cases: [ApiFailure, ApiHttpError][] = [
		[
			new ValidationError({
				details: [{ message: "m", path: "p" }],
				message: "Bad",
			}),
			badRequest("Bad", [{ message: "m", path: "p" }]),
		],
		[new Unauthorized({ message: "Sign in required" }), unauthorized()],
		[new PaymentRequired({ message: "Pay" }), paymentRequired("Pay")],
		[new Forbidden({ message: "No" }), forbidden("No")],
		[new NotFound({ message: "Not found" }), notFound()],
		[
			new NotFound({ code: "invite_invalid", gone: true, message: "Gone" }),
			new ApiHttpError(410, "invite_invalid", "Gone"),
		],
		[new Conflict({ code: "busy", message: "Busy" }), conflict("Busy", "busy")],
		[new Conflict({ message: "Taken" }), conflict("Taken")],
		[new RateLimited({ retryAfterSeconds: 9 }), tooManyRequests(9)],
		[
			new UpstreamFailure({
				code: "unavailable",
				message: "Later",
				status: 503,
			}),
			serviceUnavailable("Later"),
		],
	];

	for (const [failure, legacy] of cases) {
		test(`${failure._tag} answers like the legacy helper (${legacy.status})`, () => {
			expect(shape(failureToHttp(failure))).toEqual(shape(legacy));
		});
	}
});

describe("failureFromHttp", () => {
	const errors: ApiHttpError[] = [
		badRequest("Bad", [{ message: "m", path: "p" }]),
		unauthorized(),
		paymentRequired("Pay"),
		forbidden("No"),
		notFound(),
		new ApiHttpError(410, "invite_invalid", "Gone", { status: "revoked" }),
		conflict("Busy", "busy"),
		agentOutdated("players"),
		tooManyRequests(3),
		new ApiHttpError(429, "custom_limit", "Slow down"),
		new ApiHttpError(413, "too_large", "Too big"),
		serviceUnavailable("Later"),
		new ApiHttpError(403, "deletion_pending", "Scheduled"),
	];

	for (const error of errors) {
		test(`${error.status} ${error.code} round-trips exactly`, () => {
			const back = failureToHttp(failureFromHttp(error));
			expect(back).toBeInstanceOf(ApiHttpError);
			expect({
				code: back.code,
				details: back.details,
				message: back.message,
				status: back.status,
			}).toEqual({
				code: error.code,
				details: error.details,
				message: error.message,
				status: error.status,
			});
		});
	}

	test("picks the tag by status", () => {
		expect(failureFromHttp(tooManyRequests(3))._tag).toBe("RateLimited");
		expect(failureFromHttp(new ApiHttpError(429, "x", "y"))._tag).toBe(
			"UpstreamFailure"
		);
		expect(failureFromHttp(agentOutdated("x"))._tag).toBe("Conflict");
		expect(failureFromHttp(new ApiHttpError(410, "x", "y"))._tag).toBe(
			"NotFound"
		);
	});
});

describe("toApiFailure", () => {
	test("maps agent RPC errors like rpcErrorToHttp", () => {
		const failure = toApiFailure(new RpcError("timeout", "too slow"));
		expect(failure && shape(failureToHttp(failure))).toEqual({
			body: '{"error":{"code":"timeout","message":"too slow"}}',
			status: 504,
		});
		const offline = toApiFailure(new RpcError("agent_offline", "x"));
		expect(offline && failureToHttp(offline).status).toBe(503);
	});

	test("maps a missing agent feature to 409 agent_outdated", () => {
		const failure = toApiFailure(new FeatureMissingError("players"));
		expect(failure && shape(failureToHttp(failure))).toEqual(
			shape(agentOutdated("players"))
		);
	});

	test("maps a ZodError to 400 Invalid request", () => {
		const result = z.object({ name: z.string() }).safeParse({});
		const failure = toApiFailure(result.error);
		expect(failure?._tag).toBe("ValidationError");
		expect(failure && failureToHttp(failure).message).toBe("Invalid request");
	});

	test("keeps typed failures and leaves other errors as defects", () => {
		const failure = new Forbidden({ message: "No" });
		expect(toApiFailure(failure)).toBe(failure);
		expect(toApiFailure(new Error("boom"))).toBeNull();
		expect(toApiFailure("boom")).toBeNull();
	});
});

describe("attempt", () => {
	test("succeeds with the promise value", async () => {
		const exit = await Effect.runPromiseExit(attempt(() => Promise.resolve(1)));
		expect(exit).toEqual(Exit.succeed(1));
	});

	test("turns a thrown ApiHttpError into a typed failure", async () => {
		const exit = await Effect.runPromiseExit(
			attempt(() => Promise.reject(notFound("Server not found")))
		);
		expect(Exit.isFailure(exit)).toBe(true);
		const found = Exit.findErrorOption(exit);
		expect(found._tag === "Some" && found.value._tag).toBe("NotFound");
	});

	test("turns any other rejection into a defect", async () => {
		const boom = new Error("boom");
		const exit = await Effect.runPromiseExit(
			attempt(() => Promise.reject(boom))
		);
		expect(Exit.hasDies(exit)).toBe(true);
		expect(Exit.hasFails(exit)).toBe(false);
	});

	test("attemptSync maps thrown errors the same way", async () => {
		const failed = await Effect.runPromiseExit(
			attemptSync(() => {
				throw forbidden("No");
			})
		);
		const found = Exit.findErrorOption(failed);
		expect(found._tag === "Some" && found.value._tag).toBe("Forbidden");
		const died = await Effect.runPromiseExit(
			attemptSync(() => {
				throw new TypeError("bug");
			})
		);
		expect(Exit.hasDies(died)).toBe(true);
	});
});
