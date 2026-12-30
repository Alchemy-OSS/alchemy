import { createHash } from "node:crypto";
import type { Auth } from "@alchemy/auth";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { WsTicket } from "@alchemy/db/models/ws-ticket.model";
import {
	API_KEY_CREATED_SERVERS,
	type ApiKeyDto,
	type ApiKeyScope,
	ApiKeyScopeSchema,
	type CreateApiKeyInput,
	CreateApiKeyInputSchema,
	MAX_API_KEYS_PER_USER,
	type UpdateApiKeyInput,
} from "@alchemy/shared/api-keys";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import { ApiHttpError, badRequest, conflict, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { countKeyRequest } from "./api-key-window";

const log = createLogger("api-keys");

const DAY_SECONDS = 24 * 60 * 60;
const API_KEY_MODEL = "apikey";
/** The plugin's code for a key it does not know, and for a check that failed. */
const UNKNOWN_KEY_CODE = "INVALID_API_KEY";
/** How long the second look at a refused key may take. */
const SECOND_LOOK_MS = 3000;

/** A stored key as the plugin returns it (no hash). */
export interface StoredApiKey {
	createdAt: Date | string;
	enabled: boolean | null;
	expiresAt: Date | string | null;
	id: string;
	lastRequest: Date | string | null;
	metadata: unknown;
	name: string | null;
	referenceId: string;
	start: string | null;
}

/** A verified key: owner and parsed scope. */
export interface VerifiedApiKey {
	keyId: string;
	scope: ApiKeyScope;
	userId: string;
}

/**
 * Why a key was refused. `invalid`: unknown, disabled, expired or without a
 * valid scope. `unavailable`: the check itself failed, so nothing is known
 * about the key (#196).
 */
export type VerifyFailure =
	| { reason: "invalid" | "unavailable" }
	| { reason: "rate_limited"; retryAfterSeconds: number };

export type VerifyResult =
	| { key: VerifiedApiKey; ok: true }
	| ({ ok: false } & VerifyFailure);

/** The part of the Better Auth instance (with the apiKey plugin) this service uses. */
export interface ApiKeyAuth {
	$context: Promise<{
		adapter: {
			delete: (args: {
				model: string;
				where: { field: string; value: string }[];
			}) => Promise<void>;
			findMany: (args: {
				model: string;
				where: { field: string; value: string }[];
			}) => Promise<unknown[]>;
		};
	}>;
	api: {
		createApiKey: (args: {
			body: {
				expiresIn?: number | null;
				metadata?: unknown;
				name?: string;
				userId?: string;
			};
		}) => Promise<StoredApiKey & { key: string }>;
		updateApiKey: (args: {
			body: {
				enabled?: boolean;
				keyId: string;
				metadata?: unknown;
				name?: string;
				userId?: string;
			};
		}) => Promise<StoredApiKey>;
		verifyApiKey: (args: { body: { key: string } }) => Promise<{
			error: { code?: string; message?: string } | null;
			key: StoredApiKey | null;
			valid: boolean;
		}>;
	};
}

/**
 * The scope as a request uses it: "created" becomes the ids of the servers
 * this key created that its user still owns. Sorted, so two reads of an
 * unchanged key compare equal (the panel socket re-checks that way).
 */
export async function resolveCreatedServers(
	scope: ApiKeyScope,
	userId: string,
	keyId: string
): Promise<ApiKeyScope> {
	if (scope.serverIds !== API_KEY_CREATED_SERVERS) {
		return scope;
	}
	const servers = await GameServer.find(
		{
			$or: [
				{ "complimentary.createdByKeyId": keyId },
				{ "partner.keyId": keyId },
			],
			status: { $ne: "deleted" },
			userId,
		},
		{ _id: 1 }
	)
		.lean()
		.exec();
	return {
		...scope,
		serverIds: servers.map((server) => server._id.toString()).sort(),
	};
}

/** Drop the not-yet-redeemed WebSocket tickets of a key. */
async function revokeTickets(keyId: string): Promise<void> {
	await WsTicket.deleteMany({ keyId }).exec();
}

const iso = (value: Date | string | null | undefined): string | null =>
	value ? new Date(value).toISOString() : null;

/** Metadata comes back parsed or as JSON text depending on the path. */
function parseMetadata(metadata: unknown): unknown {
	if (typeof metadata !== "string") {
		return metadata;
	}
	try {
		return JSON.parse(metadata);
	} catch {
		return null;
	}
}

/**
 * Stamp written next to `scope` in a key's metadata since the `members`
 * permission exists. A key without it was stored when there were twelve
 * permissions (see {@link upgradeLegacyScope}).
 */
export const SCOPE_PERMISSIONS_VERSION = 2;

/** Every permission that existed before `members`. */
const LEGACY_PERMISSIONS = PERMISSIONS.filter(
	(permission) => permission !== "members"
);

/** Metadata of a key written now: the scope and the stamp. */
function scopeMetadata(scope: unknown) {
	return { permissionsVersion: SCOPE_PERMISSIONS_VERSION, scope };
}

/**
 * An owner key acts as the owner only while it holds every permission.
 * Owner keys stored before `members` existed hold the twelve permissions
 * of that time, so without this they would silently stop being owner keys.
 * Such a key (no stamp, owner key, all twelve) is read as also holding
 * `members`: exactly the access it had, which included managing members.
 * Stamped keys are read as stored.
 */
export function upgradeLegacyScope(
	scope: ApiKeyScope,
	stamped: boolean
): ApiKeyScope {
	if (stamped || !scope.ownerKey || scope.permissions.includes("members")) {
		return scope;
	}
	if (!LEGACY_PERMISSIONS.every((p) => scope.permissions.includes(p))) {
		return scope;
	}
	return { ...scope, permissions: [...PERMISSIONS] };
}

/** The scope stored on a key, or null when it is missing / malformed (the key is then unusable). */
export function keyScope(
	key: Pick<StoredApiKey, "metadata">
): ApiKeyScope | null {
	const metadata = parseMetadata(key.metadata) as {
		permissionsVersion?: unknown;
		scope?: unknown;
	} | null;
	const parsed = ApiKeyScopeSchema.safeParse(metadata?.scope);
	if (!parsed.success) {
		return null;
	}
	const stamped =
		typeof metadata?.permissionsVersion === "number" &&
		metadata.permissionsVersion >= SCOPE_PERMISSIONS_VERSION;
	return upgradeLegacyScope(parsed.data, stamped);
}

export function toApiKeyDto(key: StoredApiKey): ApiKeyDto | null {
	const scope = keyScope(key);
	if (!scope) {
		return null;
	}
	return {
		createdAt: iso(key.createdAt) ?? new Date(0).toISOString(),
		enabled: key.enabled !== false,
		expiresAt: iso(key.expiresAt),
		id: key.id,
		lastUsedAt: iso(key.lastRequest),
		name: key.name ?? "",
		scope,
		start: key.start ?? null,
	};
}

/**
 * Personal API keys (v4 F3) on top of the Better Auth apiKey plugin:
 * create / update / verify go through the plugin's server-side endpoints
 * (hashing, expiry, `lastRequest`), list / delete use its adapter scoped by
 * `referenceId` (the plugin's own list / delete need a session cookie, which
 * API routes may not have). The rate limit is `./api-key-window`.
 */
export class ApiKeyService {
	private readonly getAuth: () => ApiKeyAuth;

	constructor(getAuth: () => ApiKeyAuth) {
		this.getAuth = getAuth;
	}

	/** Build from the app's Better Auth instance. */
	static fromAuth(auth: Auth | (() => Auth)): ApiKeyService {
		return new ApiKeyService(
			() =>
				(typeof auth === "function" ? auth() : auth) as unknown as ApiKeyAuth
		);
	}

	private async adapter() {
		return (await this.getAuth().$context).adapter;
	}

	private async storedKeys(userId: string): Promise<StoredApiKey[]> {
		const adapter = await this.adapter();
		const rows = await adapter.findMany({
			model: API_KEY_MODEL,
			where: [{ field: "referenceId", value: userId }],
		});
		return rows as StoredApiKey[];
	}

	async list(userId: string): Promise<ApiKeyDto[]> {
		const keys = await this.storedKeys(userId);
		return keys
			.map((key) => toApiKeyDto(key))
			.filter((key): key is ApiKeyDto => key !== null)
			.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	}

	async create(
		userId: string,
		raw: CreateApiKeyInput
	): Promise<{ apiKey: ApiKeyDto; key: string }> {
		const input = CreateApiKeyInputSchema.parse(raw);
		const existing = await this.storedKeys(userId);
		if (existing.length >= MAX_API_KEYS_PER_USER) {
			throw conflict(
				`You can have at most ${MAX_API_KEYS_PER_USER} API keys`,
				"api_key_limit"
			);
		}
		const created = await this.getAuth().api.createApiKey({
			body: {
				expiresIn: input.expiresInDays
					? input.expiresInDays * DAY_SECONDS
					: null,
				metadata: scopeMetadata(input.scope),
				name: input.name,
				userId,
			},
		});
		const apiKey = toApiKeyDto({
			...created,
			metadata: scopeMetadata(input.scope),
		});
		if (!apiKey) {
			throw new ApiHttpError(500, "internal", "The key could not be created");
		}
		return { apiKey, key: created.key };
	}

	private async owned(userId: string, keyId: string): Promise<StoredApiKey> {
		const key = (await this.storedKeys(userId)).find((k) => k.id === keyId);
		if (!key) {
			throw notFound("API key not found");
		}
		return key;
	}

	async update(
		userId: string,
		keyId: string,
		input: UpdateApiKeyInput
	): Promise<ApiKeyDto> {
		const current = await this.owned(userId, keyId);
		const scope = input.scope
			? ApiKeyScopeSchema.parse(input.scope)
			: keyScope(current);
		if (!scope) {
			throw badRequest("This key has no valid scope; set one");
		}
		const updated = await this.getAuth().api.updateApiKey({
			body: {
				keyId,
				userId,
				...(input.enabled === undefined ? {} : { enabled: input.enabled }),
				...(input.name === undefined ? {} : { name: input.name }),
				...(input.scope ? { metadata: scopeMetadata(scope) } : {}),
			},
		});
		const dto = toApiKeyDto({ ...updated, metadata: scopeMetadata(scope) });
		if (!dto) {
			throw new ApiHttpError(500, "internal", "The key could not be updated");
		}
		// Tickets carry a scope snapshot: a disabled or rescoped key's
		// outstanding tickets must not open sockets with the old scope.
		if (input.enabled === false || input.scope) {
			await revokeTickets(keyId);
		}
		return dto;
	}

	async remove(userId: string, keyId: string): Promise<void> {
		await this.owned(userId, keyId);
		const adapter = await this.adapter();
		await adapter.delete({
			model: API_KEY_MODEL,
			where: [{ field: "id", value: keyId }],
		});
		await revokeTickets(keyId);
	}

	/**
	 * The key's scope as stored right now, or null when the key is gone,
	 * disabled, expired or has no valid scope. Long-lived connections (the
	 * panel socket) re-check with this so a revoked key stops working.
	 */
	async currentScope(
		userId: string,
		keyId: string,
		now = new Date()
	): Promise<ApiKeyScope | null> {
		const key = (await this.storedKeys(userId)).find((k) => k.id === keyId);
		if (!key || key.enabled === false) {
			return null;
		}
		if (key.expiresAt && new Date(key.expiresAt).getTime() <= now.getTime()) {
			return null;
		}
		const scope = keyScope(key);
		return scope ? await resolveCreatedServers(scope, userId, keyId) : null;
	}

	/**
	 * Whether a key the plugin called unknown is stored and usable. The
	 * plugin gives the same answer when its own database call failed, and
	 * then the caller must not hear that the key is wrong (#196). Throws when
	 * this look fails too.
	 */
	private async storedAndActive(key: string): Promise<boolean> {
		const look = async () => {
			const adapter = await this.adapter();
			// The plugin's hash of a key: SHA-256, base64url without padding.
			const hash = createHash("sha256").update(key).digest("base64url");
			return (await adapter.findMany({
				model: API_KEY_MODEL,
				where: [{ field: "key", value: hash }],
			})) as StoredApiKey[];
		};
		// The plugin's failed call may have waited long for the database.
		const tooSlow = async (): Promise<never> => {
			await Bun.sleep(SECOND_LOOK_MS);
			throw new Error("the second look at the key took too long");
		};
		const [row] = await Promise.race([look(), tooSlow()]);
		return (
			row !== undefined &&
			row.enabled !== false &&
			!(row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now())
		);
	}

	private async check(key: string): Promise<VerifyResult> {
		const result = await this.getAuth().api.verifyApiKey({ body: { key } });
		if (!(result.valid && result.key)) {
			if (
				result.error?.code === UNKNOWN_KEY_CODE &&
				(await this.storedAndActive(key))
			) {
				throw new Error("the check of a stored key failed");
			}
			return { ok: false, reason: "invalid" };
		}
		const { id: keyId, referenceId: userId } = result.key;
		const window = await countKeyRequest(keyId);
		if (window?.allowed === false) {
			return {
				ok: false,
				reason: "rate_limited",
				retryAfterSeconds: window.retryAfterSeconds,
			};
		}
		const scope = keyScope(result.key);
		// No window: the key was deleted while it was being checked.
		if (!(window && scope)) {
			return { ok: false, reason: "invalid" };
		}
		return {
			key: {
				keyId,
				scope: await resolveCreatedServers(scope, userId, keyId),
				userId,
			},
			ok: true,
		};
	}

	/** Verify a presented key: the owner and scope, or why it was refused. */
	async verify(key: string): Promise<VerifyResult> {
		try {
			return await this.check(key);
		} catch (error) {
			log.warn("api key check failed", { error: errorMessage(error) });
			return { ok: false, reason: "unavailable" };
		}
	}
}
