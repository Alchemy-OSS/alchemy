import {
	API_KEY_CREATED_SERVERS,
	API_KEY_MAX_SERVER_IDS,
	API_KEY_PREFIX,
	type ApiKeyDto,
	type ApiKeyScope,
	type CreateApiKeyInput,
} from "@alchemy/shared/api-keys";
import {
	GRANTABLE_PERMISSIONS,
	type GrantablePermission,
	normalizePermissions,
	OWNER_ONLY_PERMISSIONS,
	PERMISSIONS,
	type Permission,
} from "@alchemy/shared/permissions";

/** Account → API keys page helpers (v4 F3). */

export const EXPIRY_OPTIONS = [
	{ days: 30, label: "30 days" },
	{ days: 90, label: "90 days" },
	{ days: 365, label: "1 year" },
	{ days: null, label: "Never" },
] as const;
export type ExpiryChoice = (typeof EXPIRY_OPTIONS)[number]["days"];

/** The choice for a key that only adopts servers and detaches those again. */
export const KEY_ADOPTS_SERVERS = "adopted";

/**
 * "*" (all), "created" (only those the key creates), "adopted" (adopt and
 * detach, nothing else) or the chosen ids.
 */
export type KeyServers =
	| "*"
	| typeof API_KEY_CREATED_SERVERS
	| typeof KEY_ADOPTS_SERVERS
	| string[];

export interface KeyDraft {
	/** Text of the server limit, used with `servers: "created"`. */
	createMax: string;
	expiresInDays: ExpiryChoice;
	name: string;
	/** Also grant billing and delete on servers the user owns. */
	ownerKey: boolean;
	permissions: GrantablePermission[];
	servers: KeyServers;
}

export const DEFAULT_KEY_DRAFT: KeyDraft = {
	createMax: "1",
	expiresInDays: 90,
	name: "",
	ownerKey: false,
	permissions: normalizePermissions(["console.read", "files.read"]),
	servers: "*",
};

export type KeyDraftResult =
	| { ok: true; input: CreateApiKeyInput }
	| { ok: false; message: string };

/** Validate the create dialog and build `CreateApiKeyInput`. */
export function buildCreateKeyInput(draft: KeyDraft): KeyDraftResult {
	const name = draft.name.trim();
	if (!name) {
		return { message: "Give the key a name", ok: false };
	}
	if (draft.servers.length === 0) {
		return { message: "Pick at least one server", ok: false };
	}
	if (draft.servers === KEY_ADOPTS_SERVERS) {
		// Permissions act on servers the key reaches, and this one reaches none;
		// a scope needs at least one, so it gets the smallest.
		return {
			input: {
				expiresInDays: draft.expiresInDays,
				name,
				scope: {
					adoptServers: true,
					ownerKey: false,
					permissions: ["console.read"],
					serverIds: API_KEY_CREATED_SERVERS,
				},
			},
			ok: true,
		};
	}
	const creates = draft.servers === API_KEY_CREATED_SERVERS;
	const max = Number(draft.createMax);
	if (
		creates &&
		!(Number.isInteger(max) && max >= 1 && max <= API_KEY_MAX_SERVER_IDS)
	) {
		return {
			message: `The server limit is between 1 and ${API_KEY_MAX_SERVER_IDS}`,
			ok: false,
		};
	}
	const permissions: Permission[] = [
		...normalizePermissions(draft.permissions),
		...(draft.ownerKey ? OWNER_ONLY_PERMISSIONS : []),
	];
	if (permissions.length === 0) {
		return { message: "Pick at least one permission", ok: false };
	}
	return {
		input: {
			expiresInDays: draft.expiresInDays,
			name,
			scope: {
				...(creates ? { createServers: { max } } : {}),
				ownerKey: draft.ownerKey,
				permissions,
				serverIds: draft.servers,
			},
		},
		ok: true,
	};
}

/** The servers of a key that reaches only what it brought in itself. */
function ownServersSummary(scope: ApiKeyScope): string {
	if (scope.partner) {
		return "Servers it sells to customers";
	}
	if (scope.createServers) {
		const creates = `Servers it creates, up to ${scope.createServers.max}`;
		return scope.adoptServers ? `${creates}, and adopts servers` : creates;
	}
	return scope.adoptServers ? "Servers it adopts" : "Servers it created";
}

/** Short description of a key's scope for the table. */
export function scopeSummary(
	scope: ApiKeyScope,
	serverNames: ReadonlyMap<string, string>
): { permissions: string; servers: string } {
	let servers = "All servers";
	if (scope.serverIds === API_KEY_CREATED_SERVERS) {
		servers = ownServersSummary(scope);
	} else if (scope.serverIds !== "*") {
		servers =
			scope.serverIds.length === 1
				? (serverNames.get(scope.serverIds[0] ?? "") ?? "1 server")
				: `${scope.serverIds.length} servers`;
	}
	const all = PERMISSIONS.every((p) => scope.permissions.includes(p));
	const grantable = GRANTABLE_PERMISSIONS.every((p) =>
		scope.permissions.includes(p)
	);
	let permissions = `${scope.permissions.length} permission${scope.permissions.length === 1 ? "" : "s"}`;
	if (scope.adoptServers && !scope.createServers) {
		permissions = "Adopt and detach only";
	} else if (all && scope.ownerKey) {
		permissions = "Full owner access";
	} else if (grantable) {
		permissions = "All except billing and delete";
	}
	return { permissions, servers };
}

export type KeyStatus = "active" | "disabled" | "expired";

export function keyStatus(
	key: Pick<ApiKeyDto, "enabled" | "expiresAt">,
	now: number = Date.now()
): KeyStatus {
	if (key.expiresAt && Date.parse(key.expiresAt) <= now) {
		return "expired";
	}
	return key.enabled ? "active" : "disabled";
}

/** `agc_k3J9x2…` (never the full key). */
export function maskedKey(start: string | null): string {
	return `${start ?? API_KEY_PREFIX}…`;
}

/** curl example shown once after creating a key. */
export function curlExample(serverUrl: string, key: string): string {
	return `curl -H "Authorization: Bearer ${key}" ${serverUrl}/api/servers`;
}

/** Ways a dialog can be dismissed by accident (Base UI change reasons). */
const ACCIDENTAL_DISMISS_REASONS: ReadonlySet<string> = new Set([
	"escape-key",
	"focus-out",
	"outside-press",
]);

/**
 * Whether the "Copy your new key" dialog may close for this reason. The key is
 * shown only once, so Escape, outside clicks and focus loss are ignored and
 * only the explicit "Done" button closes it.
 */
export function newKeyDialogMayClose(reason: string): boolean {
	return !ACCIDENTAL_DISMISS_REASONS.has(reason);
}
