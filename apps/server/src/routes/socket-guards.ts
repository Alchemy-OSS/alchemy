import { GameServer } from "@alchemy/db/models/game-server.model";
import { type ApiKeyScope, apiKeyAccess } from "@alchemy/shared/api-keys";
import type { ServerAccess } from "@alchemy/shared/permissions";

import type { ActorContext } from "../lib/actor-context";
import { toApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { loadScopedServerAccess, resolveAccess } from "../services/access";
import { sessionActive } from "../services/account-security";
import type { AppDeps, SessionUser } from "../types";

const log = createLogger("routes.socket");

/** How often a socket re-checks its API key or session, and its access. */
export const KEY_RECHECK_MS = 60_000;

/** Who opened a panel socket. */
export interface SocketCaller {
	keyId: string | null;
	scope: ApiKeyScope | null;
	/** v6: the Better Auth session behind a session socket (null: key / pre-v6 ticket). */
	sessionId: string | null;
	user: SessionUser;
}

/**
 * Who an action over the socket is recorded for in Activity: like a request,
 * with the address and the app the socket was opened from.
 */
export function socketActor(
	caller: SocketCaller,
	origin: Pick<ActorContext, "ip" | "userAgent">
): ActorContext {
	return {
		actorType: caller.keyId ? "api_key" : "user",
		keyId: caller.keyId,
		userId: caller.user.id,
		...origin,
	};
}

export interface KeyGuard {
	/** Re-check the key now; false once the socket was closed. */
	check: () => Promise<boolean>;
	start: () => void;
	stop: () => void;
}

/** What a guard may do to its socket. */
export interface GuardedSocket {
	/** What the socket may show now. */
	access: () => ServerAccess;
	isRevoked: () => boolean;
	revoke: () => void;
	setAccess: (access: ServerAccess) => void;
	/**
	 * Whether the account owns the server. A scoped API key keeps the same
	 * access when its account hands the server over, so access does not say.
	 */
	setOwner?: (ownsServer: boolean) => void;
}

/**
 * Reads the caller's access again: `bus.publishAccess` only reaches the
 * sockets of the instance that handled the change, and only the ones that
 * were subscribed by then. A caller who lost the server is cut off, changed
 * permissions are applied. A deleted server has nothing left to send, so
 * its sockets stay as they are.
 */
export async function refreshAccess(
	serverId: string,
	caller: SocketCaller,
	socket: GuardedSocket
): Promise<void> {
	const before = socket.access();
	const server = await GameServer.findById(serverId).exec();
	if (!server || server.status === "deleted") {
		return;
	}
	const full = await resolveAccess(server, caller.user.id);
	const access =
		full && caller.scope ? apiKeyAccess(full, caller.scope, serverId) : full;
	// A change that arrived meanwhile is newer than what was read here.
	if (socket.isRevoked() || socket.access() !== before) {
		return;
	}
	socket.setOwner?.(full?.role === "owner");
	if (!access) {
		socket.revoke();
	} else if (JSON.stringify(access) !== JSON.stringify(before)) {
		socket.setAccess(access);
	}
}

/**
 * v4 F3: keeps a socket opened with an API key honest. The key is
 * re-checked before every action, every KEY_RECHECK_MS and at once when it
 * changes (`bus.onKeyChange`): a deleted, disabled or expired key, or one
 * no longer covering the server, closes the socket (`revoke`); a changed
 * scope updates `caller.scope` and the socket's access. The timed re-check
 * also reads the access again ({@link refreshAccess}). Null for sessions.
 */
function keyGuard(
	deps: Pick<AppDeps, "apiKeys" | "bus">,
	serverId: string,
	caller: SocketCaller,
	socket: GuardedSocket
): KeyGuard | null {
	const { keyId, user } = caller;
	if (!keyId) {
		return null;
	}
	let timer: ReturnType<typeof setInterval> | null = null;
	let off: (() => void) | null = null;
	const check = async (): Promise<boolean> => {
		if (socket.isRevoked()) {
			return false;
		}
		const scope = await deps.apiKeys.currentScope(user.id, keyId);
		if (socket.isRevoked()) {
			return false;
		}
		if (!scope) {
			socket.revoke();
			return false;
		}
		if (JSON.stringify(scope) === JSON.stringify(caller.scope)) {
			return true;
		}
		caller.scope = scope;
		try {
			const { access } = await loadScopedServerAccess(serverId, user.id, scope);
			socket.setAccess(access);
			return true;
		} catch (error) {
			if (toApiHttpError(error).status >= 500) {
				throw error;
			}
			socket.revoke();
			return false;
		}
	};
	const recheck = () => {
		check()
			.then((ok) => (ok ? refreshAccess(serverId, caller, socket) : undefined))
			.catch((error) =>
				log.warn("api key re-check failed", {
					error: errorMessage(error),
					serverId,
				})
			);
	};
	return {
		check,
		start: () => {
			timer = setInterval(recheck, KEY_RECHECK_MS);
			timer.unref?.();
			off = deps.bus.onKeyChange((changed) => {
				if (changed === keyId) {
					recheck();
				}
			});
		},
		stop: () => {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
			off?.();
			off = null;
		},
	};
}

/**
 * v6: keeps a socket opened with a session honest. The session is
 * re-checked before every action, every KEY_RECHECK_MS (revocations on
 * other instances) and at once when the user's sessions are revoked
 * (`bus.onSessionsRevoked`): a deleted or expired session closes the
 * socket. The timed re-check also reads the access again
 * ({@link refreshAccess}). Null for API keys and pre-v6 tickets (no
 * session id).
 */
function sessionGuard(
	deps: Pick<AppDeps, "bus">,
	serverId: string,
	caller: SocketCaller,
	socket: GuardedSocket
): KeyGuard | null {
	const { keyId, sessionId, user } = caller;
	if (keyId || !sessionId) {
		return null;
	}
	let timer: ReturnType<typeof setInterval> | null = null;
	let off: (() => void) | null = null;
	const check = async (): Promise<boolean> => {
		if (socket.isRevoked()) {
			return false;
		}
		const active = await sessionActive(sessionId);
		if (socket.isRevoked()) {
			return false;
		}
		if (!active) {
			socket.revoke();
			return false;
		}
		return true;
	};
	const recheck = () => {
		check()
			.then((ok) => (ok ? refreshAccess(serverId, caller, socket) : undefined))
			.catch((error) =>
				log.warn("session re-check failed", {
					error: errorMessage(error),
					serverId,
				})
			);
	};
	return {
		check,
		start: () => {
			timer = setInterval(recheck, KEY_RECHECK_MS);
			timer.unref?.();
			off = deps.bus.onSessionsRevoked((revokedUserId) => {
				if (revokedUserId === user.id) {
					recheck();
				}
			});
		},
		stop: () => {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
			off?.();
			off = null;
		},
	};
}

/** The guard of a socket: its API key, else its session; null for pre-v6 tickets. */
export function socketGuard(
	deps: Pick<AppDeps, "apiKeys" | "bus">,
	serverId: string,
	caller: SocketCaller,
	socket: GuardedSocket
): KeyGuard | null {
	return (
		keyGuard(deps, serverId, caller, socket) ??
		sessionGuard(deps, serverId, caller, socket)
	);
}
