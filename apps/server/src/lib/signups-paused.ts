import {
	SIGN_UP_PATH,
	SIGNUPS_PAUSED_CODE,
	SIGNUPS_PAUSED_MESSAGE,
	SIGNUPS_PAUSED_STATUS,
} from "@alchemy/shared/signups-paused";
import type { MiddlewareHandler } from "hono";

import type { AppConfig } from "../config";
import { errorBody } from "./errors";

const SIGN_UP_ROUTE = `/api/auth${SIGN_UP_PATH}`;
const TRAILING_SLASHES = /\/+$/;

/** Whether `path` is the sign-up route (any case, trailing slashes ignored). */
export function isSignUpPath(path: string): boolean {
	return path.replace(TRAILING_SLASHES, "").toLowerCase() === SIGN_UP_ROUTE;
}

/**
 * The pause switch for sign-ups (`SIGNUPS_PAUSED=1`,
 * `AppConfig.signupsPaused`): a sign-up is refused with 403
 * `signups_paused` before Better Auth sees it. It runs after the CORS
 * middleware, so the browser can read the answer.
 */
export function signupsPausedGuard(
	config: Pick<AppConfig, "signupsPaused">
): MiddlewareHandler {
	return async (c, next) => {
		if (
			config.signupsPaused &&
			c.req.method === "POST" &&
			isSignUpPath(c.req.path)
		) {
			return c.json(
				errorBody(SIGNUPS_PAUSED_CODE, SIGNUPS_PAUSED_MESSAGE),
				SIGNUPS_PAUSED_STATUS
			);
		}
		await next();
	};
}
