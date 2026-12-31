import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	CLIENT_CAPABILITIES_QUERY,
	type ClientCapability,
	dtoForClient,
	type GameServerDto,
	type ServerSocketMessage,
} from "@alchemy/shared/api";
import {
	type ApiKeyScope,
	apiKeyAccess,
	WS_TICKET_QUERY_PARAM,
} from "@alchemy/shared/api-keys";
import {
	accessWithoutMembers,
	hasPermission,
	type ServerAccess,
} from "@alchemy/shared/permissions";
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { WSContext } from "hono/ws";
import type { AppConfig } from "../config";
import { runAsActor } from "../lib/actor-context";
import {
	ALL_CLIENT_CAPABILITIES,
	clientCapabilitiesFrom,
} from "../lib/client-capabilities";
import { errorBody, toApiHttpError } from "../lib/errors";
import { assertServerVisible } from "../lib/game-rules";
import { createLogger, errorMessage } from "../lib/logger";
import { withoutOwnerBilling } from "../lib/member-server";
import { loadScopedServerAccess } from "../services/access";
import {
	authenticateApiKey,
	getSessionIdentity,
	malformedApiKey,
	presentedApiKey,
	requestOrigin,
} from "../services/session";
import { findSessionUser } from "../services/users";
import { redeemWsTicket } from "../services/ws-tickets";
import type { AppDeps, SessionUser } from "../types";
import { handleClientFrame } from "./socket-command";
import {
	type KeyGuard,
	type SocketCaller,
	socketActor,
	socketGuard,
} from "./socket-guards";
import { buildInitFrame } from "./socket-init";

const log = createLogger("routes.socket");

/** Close code when the user's access to the server was removed (F5). */
export const CLOSE_ACCESS_REMOVED = 4403;
/** Frames a socket queues while its `init` frame is built. */
const MAX_INIT_BACKLOG = 1000;

interface SocketContext {
	access: ServerAccess;
	/** v5: what the client parses (`?caps=`); none for pre-v5 apps. */
	capabilities: ReadonlySet<ClientCapability>;
	/** v4 F3: the API key behind the socket (ticket or header); null for sessions. */
	keyId: string | null;
	scope: ApiKeyScope | null;
	server: GameServerDoc;
	sessionId: string | null;
	user: SessionUser;
}

/**
 * Who opens the socket: a single-use `?ticket=` (v4 F3), an API key
 * header, else the session. Null = 401; throws 429 and 503 for a key.
 */
async function socketCaller(
	deps: AppDeps,
	headers: Headers,
	ticket: string | undefined,
	serverId: string
): Promise<SocketCaller | null> {
	if (ticket) {
		const redeemed = await redeemWsTicket(ticket, serverId);
		const user = redeemed ? await findSessionUser(redeemed.userId) : null;
		return redeemed && user
			? {
					keyId: redeemed.keyId,
					scope: redeemed.scope,
					sessionId: redeemed.keyId ? null : redeemed.sessionId,
					user: user as SessionUser,
				}
			: null;
	}
	const token = presentedApiKey(headers);
	if (token) {
		try {
			const { principal, user } = await authenticateApiKey(deps.apiKeys, token);
			return {
				keyId: principal.keyId,
				scope: principal.scope,
				sessionId: null,
				user,
			};
		} catch (error) {
			if (toApiHttpError(error).status === 401) {
				return null;
			}
			// Too many requests or a failed check: not a wrong key.
			throw error;
		}
	}
	// #97: a broken API key never falls back to the browser session.
	if (malformedApiKey(headers)) {
		return null;
	}
	const identity = await getSessionIdentity(deps, headers);
	return identity
		? {
				keyId: null,
				scope: null,
				sessionId: identity.sessionId,
				user: identity.user,
			}
		: null;
}

/**
 * A server DTO re-mapped to a socket's own access; v7 P1: `lastCrash`
 * (console output summary) only with `console.read`, billing only for the
 * owner's account.
 */
function withAccess(
	full: GameServerDto,
	access: ServerAccess,
	ownsServer: boolean
): GameServerDto {
	const dto = ownsServer ? full : withoutOwnerBilling(full);
	if (dto.lastCrash === undefined || hasPermission(access, "console.read")) {
		return { ...dto, access };
	}
	const { lastCrash: _hidden, ...rest } = dto;
	return { ...rest, access };
}

/**
 * What a socket with `access` may receive (F5): console output needs
 * `console.read` (the init scrollback is emptied otherwise), players need
 * `players`, schedules need `schedules`; `server` frames are re-mapped to
 * the socket's own access and (v5) to what its client parses: pre-v5
 * clients (no `plans-v5` in `?caps=`) never get a v5 plan id, which their
 * strict frame parser would drop. `ownsServer`: the socket is of the
 * owner's account, whose scoped API key has the role "member". Returns null
 * to drop the frame.
 */
export function filterFrame(
	message: ServerSocketMessage,
	access: ServerAccess,
	capabilities: ReadonlySet<ClientCapability> = ALL_CLIENT_CAPABILITIES,
	ownsServer = access.role === "owner"
): ServerSocketMessage | null {
	const serverFor = (dto: GameServerDto) =>
		dtoForClient(withAccess(dto, access, ownsServer), capabilities);
	switch (message.type) {
		case "console":
			return hasPermission(access, "console.read") ? message : null;
		case "init":
			return {
				...message,
				consoleLines: hasPermission(access, "console.read")
					? message.consoleLines
					: [],
				server: serverFor(message.server),
			};
		case "server":
			return { ...message, server: serverFor(message.server) };
		case "players":
			return hasPermission(access, "players") ? message : null;
		case "schedule":
			return hasPermission(access, "schedules") ? message : null;
		case "backupRecord":
			return hasPermission(access, "backups") ? message : null;
		case "job":
			// v3 H7: raw provisioning output only for `settings` holders.
			return hasPermission(access, "settings") || message.logAppend === ""
				? message
				: { ...message, logAppend: "" };
		default:
			return message;
	}
}

/**
 * An `access` frame as the socket's client can parse it: clients without
 * the `members-admin` capability never get the `members` permission.
 */
export function accessFrameForClient(
	message: Extract<ServerSocketMessage, { type: "access" }>,
	capabilities: ReadonlySet<ClientCapability> = ALL_CLIENT_CAPABILITIES
): ServerSocketMessage {
	if (capabilities.has("members-admin") || !message.access) {
		return message;
	}
	const access = accessWithoutMembers(message.access);
	return access === message.access ? message : { ...message, access };
}

const TRAILING_SLASHES = /\/+$/;

/**
 * Origins accepted on the console WebSocket: the browser CORS origins plus the
 * API's own origins. React Native (iOS cannot override it) sends the socket
 * URL's own origin; a cross-site browser page can never forge that, so CSRF
 * protection against other sites is unaffected.
 */
export function socketOrigins(
	config: Pick<AppConfig, "betterAuthUrl" | "corsOrigins" | "publicApiUrl">
): string[] {
	const origins = [
		...config.corsOrigins,
		config.publicApiUrl,
		config.betterAuthUrl,
	]
		.map((entry) => entry.trim().replace(TRAILING_SLASHES, ""))
		.filter(Boolean);
	return [...new Set(origins)];
}

/**
 * Origin check against cross-site WebSocket hijacking (cookies are
 * SameSite=None). Requests without an Origin (server-side clients, some
 * native stacks) are allowed: they carry no ambient browser credentials from
 * another site. Otherwise the Origin must match one of `allowed`.
 */
export function isAllowedOrigin(
	origin: string | undefined,
	allowed: readonly string[]
): boolean {
	if (!origin) {
		return true;
	}
	const normalized = origin.trim().replace(TRAILING_SLASHES, "");
	return allowed.some((entry) => {
		const plain = entry.trim().replace(TRAILING_SLASHES, "");
		try {
			const a = new URL(plain).origin;
			const b = new URL(normalized).origin;
			// Non-http(s) schemes (tauri://, app://) all have origin "null".
			return a === "null" || b === "null" ? plain === normalized : a === b;
		} catch {
			return plain === normalized;
		}
	});
}

/** `GET /api/servers/:id/ws` — live panel socket. */
export function createSocketRoutes(deps: AppDeps) {
	const { bus, store } = deps;
	const app = new Hono<{ Variables: { socket: SocketContext } }>();
	const allowedOrigins = socketOrigins(deps.config);

	app.get(
		"/:id/ws",
		async (c, next) => {
			if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
				return c.json(
					errorBody("upgrade_required", "WebSocket upgrade required"),
					426
				);
			}
			if (!isAllowedOrigin(c.req.header("origin"), allowedOrigins)) {
				return c.json(errorBody("forbidden", "Origin not allowed"), 403);
			}
			const caller = await socketCaller(
				deps,
				c.req.raw.headers,
				c.req.query(WS_TICKET_QUERY_PARAM),
				c.req.param("id")
			);
			if (!caller) {
				return c.json(errorBody("unauthorized", "Sign in required"), 401);
			}
			try {
				const { access, server } = await loadScopedServerAccess(
					c.req.param("id"),
					caller.user.id,
					caller.scope
				);
				const capabilities = clientCapabilitiesFrom(
					c.req.query(CLIENT_CAPABILITIES_QUERY),
					caller.keyId !== null
				);
				// More games: every frame of this socket carries the game id,
				// so a client that cannot parse it gets no socket (404).
				assertServerVisible(server, capabilities);
				c.set("socket", {
					access,
					capabilities,
					server,
					...caller,
				});
			} catch (error) {
				const http = toApiHttpError(error);
				return c.json(errorBody(http.code, http.message), http.status);
			}
			await next();
		},
		upgradeWebSocket((c) => {
			const context = c.get("socket") as SocketContext;
			// Read while the request is there: actions come long after it.
			const origin = requestOrigin(c);
			const { server, user } = context;
			const caller: SocketCaller = {
				keyId: context.keyId,
				scope: context.scope,
				sessionId: context.sessionId,
				user,
			};
			let { access } = context;
			let ownsServer = server.userId === user.id;
			const { capabilities } = context;
			const serverId = server._id.toString();
			let unsubscribe: (() => void) | null = null;
			let ready = false;
			let revoked = false;
			const backlog: ServerSocketMessage[] = [];

			const send = (ws: WSContext, message: ServerSocketMessage) => {
				if (revoked) {
					return;
				}
				const filtered =
					message.type === "access"
						? accessFrameForClient(message, capabilities)
						: filterFrame(message, access, capabilities, ownsServer);
				if (!filtered) {
					return;
				}
				try {
					ws.send(JSON.stringify(filtered));
				} catch {
					// Socket closing.
				}
			};
			let guard: KeyGuard | null = null;
			const cleanup = () => {
				unsubscribe?.();
				unsubscribe = null;
				guard?.stop();
				guard = null;
			};
			const onAccess = (ws: WSContext, raw: ServerAccess | null) => {
				const next =
					raw && caller.scope ? apiKeyAccess(raw, caller.scope, serverId) : raw;
				send(ws, { access: next, type: "access" });
				ownsServer = raw?.role === "owner";
				if (next) {
					access = next;
					return;
				}
				revoked = true;
				cleanup();
				try {
					ws.close(CLOSE_ACCESS_REMOVED, "access removed");
				} catch {
					// Already closed.
				}
			};
			return {
				onClose() {
					cleanup();
				},
				onError() {
					cleanup();
				},
				async onMessage(event, ws) {
					if (revoked) {
						return;
					}
					const raw = typeof event.data === "string" ? event.data : "";
					const problem = await runAsActor(socketActor(caller, origin), () =>
						handleClientFrame(
							deps,
							serverId,
							caller,
							raw,
							async () => (await guard?.check()) ?? !revoked
						)
					);
					if (problem) {
						send(ws, { message: problem, type: "error" });
					}
				},
				async onOpen(_event, ws) {
					const handle = {
						access: () => access,
						isRevoked: () => revoked,
						revoke: () => onAccess(ws, null),
						setAccess: (next: ServerAccess) => {
							access = next;
							send(ws, { access: next, type: "access" });
						},
						setOwner: (owns: boolean) => {
							ownsServer = owns;
						},
					};
					guard = socketGuard(deps, serverId, caller, handle);
					guard?.start();
					unsubscribe = bus.subscribe(
						serverId,
						(message) => {
							if (message.type === "access") {
								onAccess(ws, message.access);
							} else if (ready) {
								send(ws, message);
							} else if (backlog.length < MAX_INIT_BACKLOG) {
								backlog.push(message);
							}
						},
						user.id
					);
					// Queued console frames before this index are in the init lines.
					let consoleFrom = Number.POSITIVE_INFINITY;
					try {
						const init = await buildInitFrame(
							{ bus, hub: deps.hub, store },
							serverId,
							server,
							access,
							() => {
								consoleFrom = backlog.length;
							}
						);
						send(ws, init);
					} catch (error) {
						log.warn("socket init failed", {
							error: errorMessage(error),
							serverId,
						});
						send(ws, { message: "Failed to load server state", type: "error" });
					}
					ready = true;
					const disk = bus.getDisk(serverId);
					if (disk && disk.level !== null) {
						send(ws, disk);
					}
					for (const [index, message] of backlog.splice(0).entries()) {
						if (message.type !== "console" || index >= consoleFrom) {
							send(ws, message);
						}
					}
				},
			};
		})
	);

	return app;
}
