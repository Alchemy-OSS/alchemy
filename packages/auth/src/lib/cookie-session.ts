import type { GenericEndpointContext } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";

/** This is only done from the app, signed in with its cookie. */
export const COOKIE_SESSION_REQUIRED = "COOKIE_SESSION_REQUIRED";

const refuseAuthorization = createAuthMiddleware((ctx) => {
	const sent =
		ctx.request?.headers.has("authorization") ||
		ctx.headers?.has("authorization");
	return sent
		? Promise.reject(
				new APIError("BAD_REQUEST", {
					code: COOKIE_SESSION_REQUIRED,
					message: "Sign in with the app to do this, not with a token",
				})
			)
		: Promise.resolve();
});

/**
 * People change how they sign in from the web and native apps, and those send
 * the session cookie. This before-hook keeps the given paths to that; it goes
 * first in its plugin.
 */
export function cookieSessionOnly(paths: ReadonlySet<string>) {
	return {
		handler: refuseAuthorization,
		matcher: (ctx: Partial<Pick<GenericEndpointContext, "path">>) =>
			paths.has(ctx.path ?? ""),
	};
}
