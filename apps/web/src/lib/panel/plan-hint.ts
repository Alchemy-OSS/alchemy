import type { GameServerDto } from "@alchemy/shared/api";

/**
 * What this browser remembers about a server between visits, so that a
 * reload or a bookmark can ask for the open tab's data in the same moment as
 * the server record, instead of one round trip later.
 *
 * It only steers what is asked for ahead of time. It is never shown and
 * never trusted: the API checks every request, and the tab renders from the
 * real record. It holds no name, address or setting.
 */
export type PlanServer = Pick<
	GameServerDto,
	"access" | "agentConnected" | "gameId" | "id" | "sftpEnabled" | "status"
>;

export const PLAN_HINT_PREFIX = "alchemy:panel-hint:";

type HintStorage = Pick<
	Storage,
	"getItem" | "key" | "length" | "removeItem" | "setItem"
>;

function browserStorage(): HintStorage | null {
	try {
		return typeof window === "undefined" ? null : window.localStorage;
	} catch {
		return null;
	}
}

/** The stored form of a server's hint (the id is in the storage key). */
export function serializePlanHint(server: PlanServer): string {
	return JSON.stringify({
		access: server.access,
		agentConnected: server.agentConnected,
		gameId: server.gameId,
		sftpEnabled: server.sftpEnabled,
		status: server.status,
	});
}

function parseAccess(value: unknown): PlanServer["access"] | null {
	if (value === undefined) {
		return;
	}
	const access = value as { permissions?: unknown; role?: unknown } | null;
	if (
		access &&
		typeof access.role === "string" &&
		Array.isArray(access.permissions) &&
		access.permissions.every((entry) => typeof entry === "string")
	) {
		return access as PlanServer["access"];
	}
	return null;
}

/** Read a stored hint back. Anything malformed counts as no hint. */
export function parsePlanHint(
	id: string,
	raw: string | null
): PlanServer | undefined {
	if (!raw) {
		return;
	}
	try {
		const value = JSON.parse(raw) as Record<string, unknown> | null;
		const access = parseAccess(value?.access);
		if (
			!value ||
			access === null ||
			typeof value.agentConnected !== "boolean" ||
			typeof value.gameId !== "string" ||
			typeof value.status !== "string"
		) {
			return;
		}
		return {
			access,
			agentConnected: value.agentConnected,
			gameId: value.gameId as PlanServer["gameId"],
			id,
			sftpEnabled: value.sftpEnabled === true,
			status: value.status as PlanServer["status"],
		};
	} catch {
		// not JSON: no hint
	}
}

export function readPlanHint(
	id: string,
	storage: HintStorage | null = browserStorage()
): PlanServer | undefined {
	try {
		return parsePlanHint(id, storage?.getItem(PLAN_HINT_PREFIX + id) ?? null);
	} catch {
		// storage unavailable: no hint
	}
}

export function writePlanHint(
	server: PlanServer,
	storage: HintStorage | null = browserStorage()
): void {
	try {
		storage?.setItem(PLAN_HINT_PREFIX + server.id, serializePlanHint(server));
	} catch {
		// storage unavailable or full: a reload just loads the tab one step later
	}
}

/** Signed out: forget every server this browser remembered. */
export function clearPlanHints(
	storage: HintStorage | null = browserStorage()
): void {
	try {
		if (!storage) {
			return;
		}
		const keys: string[] = [];
		for (let index = 0; index < storage.length; index += 1) {
			const key = storage.key(index);
			if (key?.startsWith(PLAN_HINT_PREFIX)) {
				keys.push(key);
			}
		}
		for (const key of keys) {
			storage.removeItem(key);
		}
	} catch {
		// storage unavailable: nothing was remembered
	}
}
