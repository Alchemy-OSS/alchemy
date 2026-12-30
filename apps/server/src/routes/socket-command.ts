import { ClientSocketMessageSchema } from "@alchemy/shared/api";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import { hasPermission } from "@alchemy/shared/permissions";

import { toApiHttpError } from "../lib/errors";
import { assertConsoleInput } from "../lib/game-rules";
import {
	loadScopedServerAccess,
	missingPermissionMessage,
} from "../services/access";
import { logConsoleCommand } from "../services/console-activity";
import { performPower } from "../services/power";
import type { AppDeps } from "../types";
import type { SocketCaller } from "./socket-guards";

const MAX_CLIENT_FRAME = 16 * 1024;

type ScopedAccess = Awaited<ReturnType<typeof loadScopedServerAccess>>;

/**
 * Re-check the socket's caller (session or API key) and load its access
 * to the server for one action. Both reads run at the same time, one
 * database round trip instead of two in a row; the action may only go
 * ahead when both passed. Null once the caller is no longer valid (the
 * socket is closing). When the re-check changed the key's scope, access is
 * loaded again under the new scope, so a narrowed key never acts with the
 * access of its old scope.
 */
export async function authorizeSocketAction<T>(
	caller: Pick<SocketCaller, "scope">,
	checkCaller: () => Promise<boolean>,
	loadAccess: (scope: ApiKeyScope | null) => Promise<T>
): Promise<T | null> {
	// The scope this frame starts with; checkCaller may replace caller.scope.
	const { scope } = caller;
	const [valid, loaded] = await Promise.all([
		checkCaller(),
		loadAccess(scope).then(
			(value) => ({ ok: true as const, value }),
			(error: unknown) => ({ error, ok: false as const })
		),
	]);
	if (!valid) {
		return null;
	}
	if (caller.scope !== scope) {
		return await loadAccess(caller.scope);
	}
	if (!loaded.ok) {
		throw loaded.error;
	}
	return loaded.value;
}

/**
 * Handle one browser frame; returns an error message to send back, if any.
 * `checkCaller` runs before any action (not for pings): it re-checks the
 * API key or session behind the socket and returns false once the socket
 * was closed. A command needs `console.write`, power needs `power`, both
 * against access loaded fresh for this frame.
 */
export async function handleClientFrame(
	deps: AppDeps,
	serverId: string,
	caller: SocketCaller,
	raw: string,
	checkCaller: () => Promise<boolean>
): Promise<string | null> {
	const { user } = caller;
	if (raw.length === 0 || raw.length > MAX_CLIENT_FRAME) {
		return null;
	}
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		return "Invalid JSON frame";
	}
	const parsed = ClientSocketMessageSchema.safeParse(json);
	if (!parsed.success) {
		return "Invalid frame";
	}
	const message = parsed.data;
	if (message.type === "ping") {
		return null;
	}
	try {
		// Re-check access/state on every action (membership may have changed).
		const context: ScopedAccess | null = await authorizeSocketAction(
			caller,
			checkCaller,
			(scope) => loadScopedServerAccess(serverId, user.id, scope)
		);
		if (!context) {
			return null;
		}
		const { access, server: current } = context;
		if (message.type === "power") {
			if (!hasPermission(access, "power")) {
				return missingPermissionMessage("power");
			}
			await performPower(deps, current, message.action, user.id);
			return null;
		}
		if (!hasPermission(access, "console.write")) {
			return missingPermissionMessage("console.write");
		}
		assertConsoleInput(current.gameId);
		const wait = deps.limits.commands.take(user.id);
		if (wait > 0) {
			return `Slow down: retry in ${wait}s`;
		}
		await deps.hub.call(serverId, "console.command", {
			command: message.command,
		});
		await logConsoleCommand({
			command: message.command,
			server: current,
			serverId,
			userId: user.id,
		});
		return null;
	} catch (error) {
		return toApiHttpError(error).message;
	}
}
