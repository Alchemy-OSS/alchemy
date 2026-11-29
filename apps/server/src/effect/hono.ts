/**
 * Hono adapter: a route handler written as an Effect. The adapter provides
 * the request (Hono context), the signed-in user and the server being acted
 * on as request-scoped services, runs the Effect on the app runtime, and
 * hands typed failures to `app.onError` as the `ApiHttpError` the API
 * always answered with.
 *
 * Auth is untouched: `requireUser` (sign-in, sessions, API keys) keeps
 * running first as Hono middleware; the adapter only reads the user it set,
 * and `server()` calls the existing `serverFor` permission check unchanged.
 *
 * Client disconnects: GET and HEAD Effects are interrupted when the
 * request's abort signal fires, unless the route opts out with
 * `{ runToEnd: true }` (for a GET with a side effect that must happen,
 * such as an activity log line). Other methods run to the end like the
 * Hono handlers did, so a change that started is never cut in half.
 *
 * `server()` routes need `:id` in their path (`serverFor` reads it). A
 * request to one without it dies with a clear error (500, logged), and
 * `assertServerRoutes(app)` refuses such a route when the routes are
 * built.
 */
import { Cause, Context, Effect, Exit } from "effect";
import type { Handler, Context as HonoRequestContext } from "hono";
import type { RouterRoute } from "hono/types";
import type { z } from "zod";

import { readJson, readQuery } from "../lib/validate";
import {
	type AccessRequirement,
	type ServerContext,
	type ServerRouteContext,
	serverFor,
} from "../services/access";
import type { AppDeps, AppEnv, SessionUser } from "../types";
import { type ApiFailure, attempt, attemptSync, failureToHttp } from "./errors";
import { appRuntimeFor } from "./runtime";
import type { AppServices } from "./services";

/** The Hono context of the current request. */
export class HonoContext extends Context.Service<
	HonoContext,
	HonoRequestContext<AppEnv>
>()("alchemy/server/HonoContext") {}

/** The user `requireUser` resolved (session or API key). */
export class CurrentUser extends Context.Service<CurrentUser, SessionUser>()(
	"alchemy/server/CurrentUser"
) {}

/** The `:id` server with the caller's access, from `serverFor`. */
export class CurrentServer extends Context.Service<
	CurrentServer,
	ServerContext
>()("alchemy/server/CurrentServer") {}

export type RouteServices = AppServices | HonoContext;

/** Methods whose Effect stops when the client goes away. */
const INTERRUPTIBLE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

/**
 * Answer of an Effect interrupted by a client disconnect. Nobody reads it;
 * the status (nginx's "client closed request") only reaches the request
 * counter.
 */
export const CLIENT_CLOSED_STATUS = 499;

/** The response of a finished Effect; throws what `app.onError` renders. */
export function responseFromExit(
	exit: Exit.Exit<Response, ApiFailure>
): Response {
	if (Exit.isSuccess(exit)) {
		return exit.value;
	}
	const { reasons } = exit.cause;
	// A defect: thrown as is, so `app.onError` logs it and answers 500.
	const die = reasons.find(Cause.isDieReason);
	if (die) {
		throw die.defect;
	}
	const fail = reasons.find(Cause.isFailReason);
	if (fail) {
		throw failureToHttp(fail.error);
	}
	return new Response(null, { status: CLIENT_CLOSED_STATUS });
}

/** Per-route options of the adapter. */
export interface RouteOptions {
	/**
	 * Keep running a GET or HEAD Effect when the client goes away (default:
	 * interrupted). For reads with a side effect that must always happen,
	 * such as the activity log line of a backup download. Other methods
	 * always run to the end.
	 */
	readonly runToEnd?: boolean;
}

/** Run a request's Effect on the app runtime of `deps`. */
export async function runRoute(
	deps: AppDeps,
	c: HonoRequestContext<AppEnv>,
	program: Effect.Effect<Response, ApiFailure, RouteServices>,
	options: RouteOptions = {}
): Promise<Response> {
	const runtime = appRuntimeFor(deps);
	const exit = await runtime.runPromiseExit(
		Effect.provideService(program, HonoContext, c),
		INTERRUPTIBLE_METHODS.has(c.req.method) && !options.runToEnd
			? { signal: c.req.raw.signal }
			: undefined
	);
	return responseFromExit(exit);
}

/** Handlers built by `server()` (their path must hold `:id`). */
const SERVER_HANDLERS = new WeakSet<object>();

/** A `:id` path segment (optionally with a Hono pattern, never optional). */
const ID_SEGMENT = /(?:^|\/):id(?:\{.*?\})?(?:\/|$)/;

/** Whether a route path has the `:id` parameter `server()` routes need. */
export function hasIdParam(path: string): boolean {
	return ID_SEGMENT.test(path);
}

/**
 * Throw when a `server()` handler is registered on a path without `:id`.
 * Call it on a route group's Hono app once its routes are added.
 */
export function assertServerRoutes(app: {
	readonly routes: readonly RouterRoute[];
}): void {
	for (const route of app.routes) {
		if (SERVER_HANDLERS.has(route.handler) && !hasIdParam(route.path)) {
			throw new Error(
				`routes.server() needs ":id" in its path: ${route.method} ${route.path}`
			);
		}
	}
}

/** The user `requireUser` set; a route without it is a programming error. */
const currentUser = Effect.flatMap(HonoContext, (c) => {
	const user = c.get("user") as SessionUser | undefined;
	return user
		? Effect.succeed(user)
		: Effect.die(new Error("Effect route needs requireUser before it"));
});

export interface EffectRoutes {
	/** A route without a signed-in user. */
	handle: <E extends ApiFailure>(
		handler: Effect.Effect<Response, E, RouteServices>,
		options?: RouteOptions
	) => Handler<AppEnv>;
	/**
	 * A `/:id/*` route behind `requireUser`: `serverFor(c, requirement)`
	 * runs first (404 for strangers, 403 without the permission). Its path
	 * must hold `:id` (see `assertServerRoutes`).
	 */
	server: <E extends ApiFailure>(
		requirement: AccessRequirement | null,
		handler: Effect.Effect<
			Response,
			E,
			CurrentServer | CurrentUser | RouteServices
		>,
		options?: RouteOptions
	) => Handler<AppEnv>;
	/** A route behind `requireUser`. */
	user: <E extends ApiFailure>(
		handler: Effect.Effect<Response, E, CurrentUser | RouteServices>,
		options?: RouteOptions
	) => Handler<AppEnv>;
}

/** Route handler builders running on the app runtime of `deps`. */
export function effectRoutes(deps: AppDeps): EffectRoutes {
	const withUser = <E extends ApiFailure>(
		handler: Effect.Effect<Response, E, CurrentUser | RouteServices>
	) =>
		Effect.flatMap(currentUser, (user) =>
			Effect.provideService(handler, CurrentUser, user)
		);
	return {
		handle: (handler, options) => (c) => runRoute(deps, c, handler, options),
		server: (requirement, handler, options) => {
			const program = Effect.gen(function* () {
				const c = yield* HonoContext;
				// `serverFor` reads `:id`; without it every request would answer a
				// quiet 404. Fail loudly instead (500, logged).
				if (c.req.param("id") === undefined) {
					return yield* Effect.die(
						new Error(
							`routes.server() needs ":id" in its path: ${c.req.method} ${c.req.path}`
						)
					);
				}
				// The request context itself, as the Hono handlers passed it (routes
				// using `server()` are mounted on `/:id/...`).
				const context = yield* attempt(() =>
					serverFor(c as unknown as ServerRouteContext, requirement)
				);
				return yield* Effect.provideService(handler, CurrentServer, context);
			});
			const route: Handler<AppEnv> = (c) =>
				runRoute(deps, c, withUser(program), options);
			SERVER_HANDLERS.add(route);
			return route;
		},
		user: (handler, options) => (c) =>
			runRoute(deps, c, withUser(handler), options),
	};
}

/** A path parameter of the current request. */
export const routeParam = (
	name: string
): Effect.Effect<string, never, HonoContext> =>
	Effect.map(HonoContext, (c) => c.req.param(name) ?? "");

/** The JSON body validated by `readJson` (same 400 answers). */
export const jsonBody = <S extends z.ZodType>(
	schema: S
): Effect.Effect<z.infer<S>, ApiFailure, HonoContext> =>
	Effect.flatMap(HonoContext, (c) => attempt(() => readJson(c, schema)));

/** Query parameters validated by `readQuery` (same 400 answers). */
export const queryParams = <S extends z.ZodType>(
	schema: S
): Effect.Effect<z.infer<S>, ApiFailure, HonoContext> =>
	Effect.flatMap(HonoContext, (c) => attemptSync(() => readQuery(c, schema)));
