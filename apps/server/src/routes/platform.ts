import { JoinWaitlistInputSchema } from "@alchemy/shared/availability";
import {
	LEGAL_DOCUMENT_LIST,
	LEGAL_VERSION,
	type LegalIndexDto,
	showLegalTemplateBanner,
} from "@alchemy/shared/legal";
import { TURNSTILE_ACTIONS } from "@alchemy/shared/turnstile";
import { Effect } from "effect";
import { Hono } from "hono";

import { attempt, attemptSync, RateLimited } from "../effect/errors";
import { effectRoutes, HonoContext, jsonBody } from "../effect/hono";
import { Deps, ServerConfig } from "../effect/services";
import { clientIp, rateLimitKey } from "../lib/client-ip";
import { joinWaitlist, validateWaitlistInput } from "../services/waitlist";
import type { AppDeps, AppEnv } from "../types";

/**
 * v5 public routes: live plan stock (B3), the waitlist (B3/M5) and the
 * legal index (B6), as Effects.
 */
export function createPlatformRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);

	app.get(
		"/api/plans/availability",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { availability } = yield* Deps;
				c.header("Cache-Control", "public, max-age=60");
				return c.json(yield* attempt(() => availability.availability()));
			})
		)
	);

	app.post(
		"/api/waitlist",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { limits, turnstile } = yield* Deps;
				const ip = clientIp(c);
				const wait = limits.waitlist.take(rateLimitKey(ip));
				if (wait > 0) {
					return yield* new RateLimited({ retryAfterSeconds: wait });
				}
				const input = yield* jsonBody(JoinWaitlistInputSchema);
				yield* attempt(() =>
					turnstile.assert(
						input.turnstileToken,
						TURNSTILE_ACTIONS.joinWaitlist,
						ip
					)
				);
				yield* attemptSync(() => validateWaitlistInput(input));
				yield* attempt(() => joinWaitlist(input));
				// Always the same answer: never reveals whether the email was listed.
				return c.json({ ok: true as const });
			})
		)
	);

	app.get(
		"/api/legal",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const config = yield* ServerConfig;
				const body: LegalIndexDto = {
					documents: LEGAL_DOCUMENT_LIST.map((doc) => ({ ...doc })),
					templateBanner: showLegalTemplateBanner({
						config: config.legal,
						production: config.nodeEnv === "production",
					}),
					version: LEGAL_VERSION,
				};
				c.header("Cache-Control", "public, max-age=300");
				return c.json(body);
			})
		)
	);

	return app;
}
