import {
	AddCustomDomainInputSchema,
	CustomDomainHostSchema,
} from "@alchemy/shared/domains";
import { MetricsQuerySchema } from "@alchemy/shared/metrics";
import { Effect } from "effect";
import { Hono } from "hono";

import { attempt, attemptSync, failureFromHttp } from "../effect/errors";
import {
	assertServerRoutes,
	CurrentServer,
	CurrentUser,
	effectRoutes,
	HonoContext,
	jsonBody,
	queryParams,
	routeParam,
} from "../effect/hono";
import { conflict, notFound } from "../lib/errors";
import { logActivity } from "../services/activity";
import { domainsResponse, toCustomDomainDto } from "../services/domains";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

const vanityDisabled = () =>
	conflict("Custom domains need a platform DNS zone", "domains_disabled");

/**
 * v4 per-server routes: SFTP connection details (F9), metrics history
 * (F11) and custom domains (F5), as Effects. SFTP details keep the
 * `files.read` access check and call `sftp.serverInfo` unchanged with the
 * signed-in user.
 */
export function createServerNetworkRoutes(deps: AppDeps) {
	const { config, domains, metrics, sftp } = deps;
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	app.get(
		"/:id/sftp",
		routes.server(
			"files.read",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { access, server } = yield* CurrentServer;
				return c.json(
					yield* attempt(() => sftp.serverInfo(server, access, user.id))
				);
			})
		)
	);

	app.get(
		"/:id/metrics",
		routes.server(
			"console.read",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server } = yield* CurrentServer;
				const { range, series } = yield* queryParams(MetricsQuerySchema);
				return c.json(
					yield* attempt(() => metrics.query(server, range, series))
				);
			})
		)
	);

	app.get(
		"/:id/domains",
		routes.server(
			"settings",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server } = yield* CurrentServer;
				return c.json(domainsResponse(server, config.dnsZone));
			})
		)
	);

	app.post(
		"/:id/domains",
		routes.server(
			"settings",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				if (!config.dnsZone) {
					return yield* Effect.fail(failureFromHttp(vanityDisabled()));
				}
				const { host } = yield* jsonBody(AddCustomDomainInputSchema);
				const updated = yield* attempt(() => domains.add(server, host));
				const domain = (updated.customDomains ?? []).find(
					(d) => d.host === host
				);
				if (!domain) {
					return yield* Effect.fail(
						failureFromHttp(notFound("Domain not found"))
					);
				}
				yield* attempt(() =>
					logActivity({
						message: `Custom domain ${host} added`,
						metadata: { host },
						serverId,
						type: "domains.added",
						userId: user.id,
					})
				);
				return c.json(toCustomDomainDto(updated, domain, config.dnsZone), 201);
			})
		)
	);

	const hostParam = (raw: string): string => {
		const parsed = CustomDomainHostSchema.safeParse(decodeURIComponent(raw));
		if (!parsed.success) {
			throw notFound("Domain not found");
		}
		return parsed.data;
	};

	/** The `:host` path parameter, checked (404; a broken escape is the old 500). */
	const hostOf = Effect.flatMap(routeParam("host"), (raw) =>
		attemptSync(() => hostParam(raw))
	);

	app.post(
		"/:id/domains/:host/verify",
		routes.server(
			"settings",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { server } = yield* CurrentServer;
				const host = yield* hostOf;
				const updated = yield* attempt(() => domains.verify(server, host));
				const domain = (updated.customDomains ?? []).find(
					(d) => d.host === host
				);
				if (!domain) {
					return yield* Effect.fail(
						failureFromHttp(notFound("Domain not found"))
					);
				}
				return c.json(toCustomDomainDto(updated, domain, config.dnsZone));
			})
		)
	);

	app.delete(
		"/:id/domains/:host",
		routes.server(
			"settings",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { server, serverId } = yield* CurrentServer;
				const host = yield* hostOf;
				yield* attempt(() => domains.remove(server, host));
				yield* attempt(() =>
					logActivity({
						message: `Custom domain ${host} removed`,
						metadata: { host },
						serverId,
						type: "domains.removed",
						userId: user.id,
					})
				);
				return c.json({ ok: true });
			})
		)
	);

	assertServerRoutes(app);
	return app;
}
