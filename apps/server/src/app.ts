import { CLIENT_IP_HEADER, DISABLED_AUTH_PATHS } from "@alchemy/auth";
import {
	CLIENT_CAPABILITIES_HEADER,
	CLIENT_CAPABILITIES_QUERY,
} from "@alchemy/shared/api";
import { gateOpen, type ReleaseGate } from "@alchemy/shared/release";
import {
	REQUEST_ID_HEADER,
	scrubSecrets,
	shortErrorId,
} from "@alchemy/shared/tracing";
import { UPLOAD_PART_MAX_BYTES } from "@alchemy/shared/upload-parts";
import type { BetterAuthInstance } from "evlog/better-auth";
import { createAuthMiddleware } from "evlog/better-auth";
import { createFsDrain } from "evlog/fs";
import { evlog } from "evlog/hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import {
	type PolarCustomerUser,
	polarCustomerLinkerFor,
} from "./billing/polar-customer-link";
import { sharedCustomerAnswer } from "./billing/shared-customer-routes";
import { BUILD_SHA } from "./lib/build-info";
import {
	clientCapabilitiesFrom,
	runWithClientCapabilities,
} from "./lib/client-capabilities";
import { clientIp } from "./lib/client-ip";
import { CORS_ALLOW_HEADERS } from "./lib/cors-headers";
import { errorBody, retryAfterOf, toApiHttpError } from "./lib/errors";
import { compressJson, serverTiming, timed } from "./lib/http-speed";
import { activeLogDrain, composeDrains } from "./lib/log-drains";
import { createLogger } from "./lib/logger";
import { DATABASES_GATE, previewGuard, routesMounted } from "./lib/preview";
import { setRequestUser } from "./lib/request-context";
import { requestId } from "./lib/request-id";
import { enrichRequestEvent, redactSecretPath } from "./lib/request-log";
import { lookupSession } from "./lib/request-session";
import { findApiRoute } from "./lib/route-registry";
import { securityHeaders } from "./lib/security-headers";
import { signupsPausedGuard } from "./lib/signups-paused";
import { polarWebhookOnce } from "./lib/webhook-once";
import { countHttpRequest } from "./observability/counters";
import { createAccountRoutes } from "./routes/account";
import { createAdminRoutes, createInternalAdminRoutes } from "./routes/admin";
import { createAiRoutes } from "./routes/ai";
import { createBackupExcludeRoutes } from "./routes/backup-exclude";
import { createBackupStorageRoutes } from "./routes/backup-storage";
import { createBackupRoutes } from "./routes/backups";
import { createCatalogRoutes } from "./routes/catalog";
import { createClientErrorRoutes } from "./routes/client-errors";
import { createCrashRoutes } from "./routes/crashes";
import { createDatabaseRoutes } from "./routes/databases";
import { createDatapackRoutes } from "./routes/datapacks";
import { createE2eRoutes } from "./routes/e2e";
import { createFileRoutes } from "./routes/files";
import { createGameContentRoutes } from "./routes/game-content";
import { createHealthRoutes } from "./routes/health";
import { createInternalMetricsRoutes } from "./routes/internal-metrics";
import { createInternalNodeRoutes } from "./routes/internal-nodes";
import { createInviteRoutes } from "./routes/invites";
import { createMemberRoutes } from "./routes/members";
import { createModRoutes } from "./routes/mods";
import { createNotificationRoutes } from "./routes/notifications";
import { createOpenApiRoutes } from "./routes/openapi";
import { createPartnerRoutes } from "./routes/partner";
import { createPlanAddonsRoutes } from "./routes/plan-addons";
import { createPlatformRoutes } from "./routes/platform";
import { createPlayerRoutes } from "./routes/players";
import { createPrioritySupportRoutes } from "./routes/priority-support";
import { createPublicRoutes } from "./routes/public";
import { createPublicDownloadRoutes } from "./routes/public-downloads";
import { createScheduleRoutes } from "./routes/schedules";
import { createServerNetworkRoutes } from "./routes/server-network";
import { createServerRoutes } from "./routes/servers";
import { createSocketRoutes, isAllowedOrigin } from "./routes/socket";
import { createSourceModRoutes } from "./routes/source-mods";
import { createStatusRoutes } from "./routes/status";
import { createSteamUpdateRoutes } from "./routes/steam-updates";
import { createUnresponsiveRoutes } from "./routes/unresponsive";
import { createWakerRoutes } from "./routes/waker";
import { createWalletRoutes } from "./routes/wallet";
import { createXpromoRoutes } from "./routes/xpromo";
import { needsFreshSession, presentedApiKey } from "./services/session";
import { createTunnelRoutes } from "./tunnel/route";
import type { AppDeps, AppEnv } from "./types";

const log = createLogger("http");

const NATIVE_APP_URL = "alchemy://";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const MIB = 1024 * 1024;
/** Default request body cap; Bun's server-wide cap (~2 GiB) exists only for uploads. */
const DEFAULT_BODY_LIMIT = MIB;
const UPLOAD_PATH = /\/files\/upload$/;
/** Larger bodies: the text editor (5M chars as JSON), a part of a file, AI chat history. */
const BODY_LIMITS: readonly [RegExp, number][] = [
	[/\/files\/content$/, 32 * MIB],
	[/\/files\/uploads\/[^/]+$/, UPLOAD_PART_MAX_BYTES],
	[/\/ai$/, 8 * MIB],
];

function bodyLimitFor(path: string): number {
	for (const [pattern, limit] of BODY_LIMITS) {
		if (pattern.test(path)) {
			return limit;
		}
	}
	return DEFAULT_BODY_LIMIT;
}
/** App schemes `/polar/success` may open: never a web site (#191), Expo Go only outside production. */
export function allowedNativeProtocols(
	config: Pick<AppDeps["config"], "nativeAppOrigins" | "nodeEnv">
): Set<string> {
	const protocols = new Set<string>([new URL(NATIVE_APP_URL).protocol]);
	for (const origin of config.nativeAppOrigins) {
		if (URL.canParse(origin)) {
			protocols.add(new URL(origin).protocol);
		}
	}
	protocols.delete("http:");
	protocols.delete("https:");
	if (config.nodeEnv !== "production") {
		protocols.add("exp:");
	}
	return protocols;
}

/**
 * v6 L8: hand Better Auth the client address resolved by the trusted-proxy
 * rules (`clientIp`) in {@link CLIENT_IP_HEADER}, replacing anything the
 * client sent. Better Auth reads only that header (rate limits, session
 * IPs, the audit log), never a spoofable `X-Forwarded-For`.
 */
export function withClientIpHeader(request: Request, ip: string): Request {
	const headers = new Headers(request.headers);
	headers.delete(CLIENT_IP_HEADER);
	if (ip) {
		headers.set(CLIENT_IP_HEADER, ip);
	}
	return new Request(request, { headers });
}

/** Bounded `route` label: the registry path, or a coarse area. */
export function metricsRouteLabel(method: string, path: string): string {
	const route = findApiRoute(method, path);
	if (route) {
		return route.path;
	}
	for (const prefix of METRICS_AREAS) {
		if (path === prefix || path.startsWith(`${prefix}/`)) {
			return `${prefix}/*`;
		}
	}
	return "other";
}

/** Unregistered paths are counted per area (bounded label values). */
const METRICS_AREAS = [
	"/api/auth",
	"/agent",
	"/internal",
	"/health",
	"/polar",
	"/api/_test",
	"/api",
] as const;

/** Build the Hono application (no side effects; boot lives in index.ts). */
export function createApp(deps: AppDeps) {
	const { auth, config } = deps;
	const released = (gate: ReleaseGate) => gateOpen(gate, deps.released);
	const app = new Hono<AppEnv>();
	const nativeProtocols = allowedNativeProtocols(config);

	// Every request has an id first (`x-request-id`, returned in the answer
	// and on every log line of the request).
	app.use("*", requestId());
	// #90: framing, sniffing, referrer and HTTPS headers on every answer.
	app.use("*", securityHeaders());

	app.onError((error, c) => {
		const http = toApiHttpError(error);
		if (http.status >= 500 && http.code === "internal") {
			const id = c.get("requestId");
			const message = error instanceof Error ? error.message : String(error);
			const stack = error instanceof Error ? error.stack : undefined;
			log.error("unhandled error", {
				buildSha: BUILD_SHA,
				error: scrubSecrets(message),
				errorId: id ? shortErrorId(id) : undefined,
				method: c.req.method,
				path: redactSecretPath(c.req.path),
				requestId: id,
				stack: stack ? scrubSecrets(stack) : undefined,
				userAgent: c.req.header("user-agent")?.slice(0, 300),
			});
		}
		const retry = retryAfterOf(http);
		if (retry) {
			c.header("Retry-After", String(retry));
		}
		return c.json(
			errorBody(http.code, http.message, http.details),
			http.status
		);
	});
	app.notFound((c) =>
		c.json(
			errorBody("not_found", `No route for ${c.req.method} ${c.req.path}`),
			404
		)
	);

	// v6 OBS-2: requests by registry route and status class (per instance).
	app.use("*", async (c, next) => {
		await next();
		countHttpRequest(
			c.req.method,
			metricsRouteLabel(c.req.method, c.req.path),
			c.res.status
		);
	});

	// Agent tunnel, waker API and health probes first: no CORS / session
	// middleware there.
	app.route(
		"/",
		createTunnelRoutes(deps.hub, {
			authFailures: deps.limits.authFailures,
			ipBinding: config.agentIpBinding,
			nodeAgents: deps.nodes?.agents ?? null,
		})
	);
	app.route("/", createWakerRoutes(deps));
	app.route("/", createHealthRoutes(deps));
	// v6 OBS-2: Prometheus scrape (404 without METRICS_TOKEN).
	app.route("/", createInternalMetricsRoutes(deps));
	// v4 F4: operator scripts (ADMIN_TOKEN; not mounted without it).
	app.route("/", createInternalAdminRoutes(deps));
	// Ryu's compute nodes (NODE_API_KEYS and a node provider; not mounted without them).
	app.route("/", createInternalNodeRoutes(deps));
	app.route("/", createPublicDownloadRoutes(deps));

	// Speed: Server-Timing and gzip for JSON on the panel and public API
	// (the agent tunnel, waker API and probes above stay as they are).
	app.use(
		"*",
		serverTiming((origin) => isAllowedOrigin(origin, config.corsOrigins))
	);
	app.use("*", compressJson());

	// v5: REST answers are mapped for what the client parses. The panel sends
	// `?caps=` on reads: a header would cost a CORS preflight on every GET.
	app.use("*", (c, next) =>
		runWithClientCapabilities(
			clientCapabilitiesFrom(
				c.req.header(CLIENT_CAPABILITIES_HEADER) ??
					c.req.query(CLIENT_CAPABILITIES_QUERY),
				presentedApiKey(c.req.raw.headers) !== null
			),
			next
		)
	);
	app.use(
		evlog({
			// Production: the global drain (LOG_DRAIN, v6 OBS-1). Elsewhere the
			// fs drain too (a middleware drain replaces the global one).
			drain:
				config.nodeEnv === "production"
					? undefined
					: composeDrains(createFsDrain(), activeLogDrain()),
			// Runs before the journal output and every drain (global or not).
			enrich: enrichRequestEvent,
		})
	);
	// evlog's user identification reads the request's one shared session
	// lookup (`requireUser` and the routes reuse it), fresh on the routes
	// that need a fresh session, so the two never ask Better Auth twice.
	const identifier = (fresh: boolean) =>
		createAuthMiddleware(
			{
				api: {
					getSession: ({ headers }: { headers: Headers }) =>
						lookupSession(auth, headers, { fresh }),
				},
			} as unknown as BetterAuthInstance,
			{
				exclude: [
					"/api/auth/**",
					"/health",
					"/health/**",
					"/api/catalog",
					"/api/catalog/**",
					"/api/plans/**",
					"/api/waitlist",
					"/api/legal",
					"/api/openapi.json",
					"/api/status",
					"/api/public/**",
					"/agent/**",
					"/internal/**",
				],
				// The user id only: no email, name or image in logs.
				fields: ["id"],
			}
		);
	const identifyUser = identifier(false);
	const identifyUserFresh = identifier(true);
	app.use("*", async (c, next) => {
		// An API key is never a session: asking Better Auth would only read
		// MongoDB for a token that cannot match (`requireUser` checks the key).
		if (!presentedApiKey(c.req.raw.headers)) {
			const identify = needsFreshSession(c.req.method, c.req.path)
				? identifyUserFresh
				: identifyUser;
			await timed(c, "auth", () =>
				identify(c.get("log"), c.req.raw.headers, c.req.path)
			);
			const identified = c.get("log").getContext().userId;
			setRequestUser(typeof identified === "string" ? identified : undefined);
		}
		await next();
	});
	app.use(
		"/*",
		cors({
			allowHeaders: CORS_ALLOW_HEADERS,
			allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
			credentials: true,
			exposeHeaders: [
				"Content-Disposition",
				"Content-Length",
				"Retry-After",
				"X-File-Size",
				REQUEST_ID_HEADER,
				"set-auth-token",
			],
			// Browsers cache a preflight per URL; 2 h is the most Chrome honours.
			maxAge: 7200,
			origin: config.corsOrigins,
		})
	);

	// CSRF: session cookies are SameSite=Lax (v3 H14; None when configured
	// for cross-site deployments), and Lax still sends them on same-site
	// subdomain requests, so reject state-changing requests from other
	// origins. Better Auth checks trustedOrigins on /api/auth/*.
	app.use("*", async (c, next) => {
		if (
			!(
				SAFE_METHODS.has(c.req.method) || c.req.path.startsWith("/api/auth/")
			) &&
			c.req.header("sec-fetch-site") !== "same-origin" &&
			!isAllowedOrigin(c.req.header("origin"), config.corsOrigins)
		) {
			return c.json(errorBody("forbidden", "Origin not allowed"), 403);
		}
		await next();
	});

	// Small body limit everywhere except the streaming upload route, which
	// pre-checks Content-Length and is capped by Bun's maxRequestBodySize.
	app.use("*", (c, next) => {
		if (c.req.method === "POST" && UPLOAD_PATH.test(c.req.path)) {
			return next();
		}
		return bodyLimit({
			maxSize: bodyLimitFor(c.req.path),
			onError: (ctx) =>
				ctx.json(errorBody("too_large", "Request body too large"), 413),
		})(c, next);
	});

	// v4 F3: API keys are managed through /api/account/api-keys (scope
	// validation, limits); the plugin's own HTTP endpoints stay closed.
	app.all("/api/auth/api-key/*", (c) =>
		c.json(errorBody("not_found", "Not found"), 404)
	);
	// Better Auth endpoints the product does not use and that would do more
	// than its own routes (`DISABLED_AUTH_PATHS`): sessions are listed and
	// revoked through /api/account/sessions, accounts deleted through
	// /api/account/deletion.
	for (const path of DISABLED_AUTH_PATHS) {
		app.all(`/api/auth${path}`, (c) =>
			c.json(errorBody("not_found", "Not found"), 404)
		);
	}
	// SIGNUPS_PAUSED: a sign-up answers 403 signups_paused (JSON, with CORS).
	app.use("/api/auth/*", signupsPausedGuard(config));
	const { polar } = deps.billing;
	if (polar) {
		const ensure = polarCustomerLinkerFor(polar, config.polarProducts);
		app.use("/api/auth/customer/*", async (c, next) => {
			const session = await lookupSession(auth, c.req.raw.headers).catch(
				() => null
			);
			const user = session?.user as PolarCustomerUser | undefined;
			if (user?.email) {
				await ensure(user);
			}
			const shared = user && (await sharedCustomerAnswer(c, deps, user.id));
			return shared ?? next();
		});
	}
	app.on(
		["POST", "GET"],
		"/api/auth/*",
		polarWebhookOnce(config.polarWebhookSecret),
		(c) => auth.handler(withClientIpHeader(c.req.raw, clientIp(c)))
	);

	app.get("/polar/success", (c) => {
		const requestUrl = new URL(c.req.url);
		const returnUrl =
			requestUrl.searchParams.get("returnUrl") || NATIVE_APP_URL;
		let redirectUrl: URL;
		try {
			redirectUrl = new URL(returnUrl);
		} catch {
			return c.text("Invalid return URL", 400);
		}
		if (!nativeProtocols.has(redirectUrl.protocol)) {
			return c.text("Invalid return URL", 400);
		}
		return c.redirect(redirectUrl.toString(), 302);
	});

	app.get("/", (c) => c.text("OK"));

	app.route("/api/catalog", createCatalogRoutes(deps));
	// v5: plan stock, waitlist, legal index (public); e2e seams (tests only).
	app.route("/", createPlatformRoutes(deps));
	// Errors the web app reports (error ids, stacks) go to the logs.
	app.route("/", createClientErrorRoutes(deps));
	app.route("/", createE2eRoutes(deps));
	app.route("/", createOpenApiRoutes(config));
	// v6 L12: public platform status.
	app.route("/", createStatusRoutes(deps));
	app.route("/", createPublicRoutes(deps));
	app.route("/", createAccountRoutes(deps));
	// Unfinished features are mounted only once released, 404 until then
	// (`@alchemy/shared/release`; `./lib/preview` on complimentary servers).
	app.use("/api/servers/*", previewGuard(deps));
	if (released("priority-support")) {
		app.route("/", createPrioritySupportRoutes(deps));
	}
	// Credits wallet (30 Nov 2026): hidden while paying with credits is.
	if (released("credits")) {
		app.route("/", createWalletRoutes(deps));
	}
	// Renown cross-promo (signed-in users).
	app.route("/", createXpromoRoutes(deps));
	app.route("/api/admin", createAdminRoutes(deps));
	app.route("/api/partner", createPartnerRoutes(deps));
	app.route("/api/invites", createInviteRoutes(deps));
	// Socket route before the generic server routes (it authenticates itself during the upgrade).
	app.route("/api/servers", createSocketRoutes(deps));
	app.route("/", createAiRoutes(deps));
	app.route("/api/servers", createFileRoutes(deps));
	app.route("/api/servers", createBackupRoutes(deps));
	app.route("/api/servers", createBackupExcludeRoutes(deps));
	// Backup storage: allowance, retention; extra GB once the add-on is released.
	app.route(
		"/api/servers",
		createBackupStorageRoutes(deps, {
			sellExtraSpace: released("backup-storage"),
		})
	);
	// Plan add-ons (extra memory, extra servers): mounted once released.
	if (released("plan-addons")) {
		app.route("/api/servers", createPlanAddonsRoutes(deps));
	}
	app.route("/api/servers", createCrashRoutes(deps));
	app.route("/api/servers", createUnresponsiveRoutes(deps));
	if (routesMounted(deps, DATABASES_GATE)) {
		app.route("/api/servers", createDatabaseRoutes(deps));
	}
	app.route("/api/servers", createMemberRoutes(deps));
	app.route("/api/servers", createScheduleRoutes(deps));
	app.route("/api/servers", createPlayerRoutes(deps));
	app.route("/api/servers", createModRoutes(deps));
	app.route("/api/servers", createSourceModRoutes(deps));
	// Parity gap 21: Modrinth datapacks.
	app.route("/api/servers", createDatapackRoutes(deps));
	app.route("/api/servers", createNotificationRoutes(deps));
	app.route("/api/servers", createServerNetworkRoutes(deps));
	app.route("/api/servers", createGameContentRoutes(deps));
	app.route("/api/servers", createSteamUpdateRoutes(deps));
	app.route("/api/servers", createServerRoutes(deps));

	return app;
}

export type App = ReturnType<typeof createApp>;
