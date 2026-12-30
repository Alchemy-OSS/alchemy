import { z } from "zod";

import { PartnerScopeSchema } from "./partner-scope";
import {
	OWNER_ACCESS,
	OWNER_ONLY_PERMISSIONS,
	PERMISSIONS,
	type Permission,
	PermissionSchema,
	type ServerAccess,
} from "./permissions";

/**
 * Personal API keys (v4 F3), built on the Better Auth `apiKey` plugin
 * (`@better-auth/api-key`, same version as better-auth): keys are random,
 * prefixed {@link API_KEY_PREFIX}, stored hashed (the plugin's default
 * sha256), with an optional expiry. The API server counts the requests of
 * each key itself ({@link API_KEY_RATE_LIMIT_MAX_REQUESTS} a minute). The
 * scope below is stored in the key's `metadata`.
 *
 * Requests authenticate with `Authorization: Bearer agc_…` (or the
 * {@link API_KEY_HEADER} header). The server's auth middleware sends any
 * bearer token starting with the prefix to `auth.api.verifyApiKey`, never
 * to the session lookup, and builds the caller's access for each server as
 * {@link apiKeyAccess}(live membership access, key scope): a key can never
 * do more than its user can do right now.
 *
 *   GET    /api/account/api-keys                 -> ApiKeysResponse       (session only)
 *   POST   /api/account/api-keys  CreateApiKeyInput -> CreateApiKeyResponse (session only; key returned once)
 *   PATCH  /api/account/api-keys/:keyId UpdateApiKeyInput -> ApiKeyDto    (session only)
 *   DELETE /api/account/api-keys/:keyId          -> { ok }                (session only)
 *   POST   /api/ws-ticket  WsTicketInput         -> WsTicketResponse      (session or key with access to the server)
 *   GET    /api/openapi.json                     -> OpenAPI 3.1 document  (public)
 *
 * Keys cannot manage keys, SFTP credentials or the account (those routes
 * need a session). Account-level actions (create a server, the general AI
 * assistant, leave a shared server) need a session or an owner key scoped
 * to all servers ({@link apiKeyHasAccountScope}). One narrow exception: an
 * operator's key with {@link ApiKeyScope.createServers} may create
 * complimentary servers (`POST /api/admin/servers`) up to its own limit, and
 * reaches only the servers it created. Another: an operator's key with
 * {@link ApiKeyScope.adoptServers} may adopt servers and detach the ones it
 * adopted itself. A third: an operator's key with {@link ApiKeyScope.partner}
 * may sell servers to outside customers (`./partner`) and reaches only the
 * servers it created. Activity entries written by key requests carry
 * `actorType: "api_key"` and `keyId`.
 */

export const API_KEY_PREFIX = "agc_";
/** Alternative header (the plugin's `apiKeyHeaders`). */
export const API_KEY_HEADER = "x-api-key";
/** Random part length (the plugin's `defaultKeyLength`). */
export const API_KEY_LENGTH = 48;
/** Characters of the key (prefix included) stored and shown as `start`. */
export const API_KEY_START_CHARS = 10;
export const MAX_API_KEYS_PER_USER = 25;
export const API_KEY_NAME_MAX_CHARS = 64;
export const API_KEY_MAX_EXPIRES_DAYS = 365;
/** Requests one key may send in each window, counted by the API server. */
export const API_KEY_RATE_LIMIT_MAX_REQUESTS = 600;
export const API_KEY_RATE_LIMIT_WINDOW_MS = 60_000;
/** Max servers listed in a key's scope (otherwise use "*"). */
export const API_KEY_MAX_SERVER_IDS = 100;
/** `serverIds` of a key that reaches only the servers it created itself. */
export const API_KEY_CREATED_SERVERS = "created";

/** Whether a bearer token is an API key (routes it to key verification). */
export function isApiKeyToken(token: string): boolean {
	return token.startsWith(API_KEY_PREFIX);
}

/** Who performed an action (ActivityLog.actorType). */
export const ActorTypeSchema = z.enum([
	"user",
	"api_key",
	"schedule",
	"waker",
	"sftp",
	"system",
]);
export type ActorType = z.infer<typeof ActorTypeSchema>;

export const ApiKeyScopeSchema = z.object({
	/**
	 * Operators only: the key may adopt servers (`POST
	 * /api/admin/servers/adopt`) and detach the ones it adopted itself, and
	 * nothing else on them. Goes with `serverIds: "created"`, which does not
	 * cover adopted servers.
	 */
	adoptServers: z.literal(true).optional(),
	/**
	 * Operators only: the key may create complimentary servers, `max` of them
	 * at once (deleted ones do not count). Goes with `serverIds: "created"`.
	 */
	createServers: z
		.object({ max: z.number().int().min(1).max(API_KEY_MAX_SERVER_IDS) })
		.optional(),
	/**
	 * Owner keys may hold `billing` / `delete` on servers the user owns and
	 * act as the owner there (members, invites). Without it those
	 * permissions are dropped.
	 */
	ownerKey: z.boolean().default(false),
	/**
	 * Operators only: the key may open checkouts for a platform's own
	 * customers (`POST /api/partner/servers`), which return to these origins
	 * only, and cancel or resume those subscriptions. Goes with `serverIds:
	 * "created"`.
	 */
	partner: PartnerScopeSchema.optional(),
	permissions: z
		.array(PermissionSchema)
		.min(1)
		.max(PERMISSIONS.length)
		.transform((list) => PERMISSIONS.filter((p) => list.includes(p))),
	/**
	 * "*" = every server the user can access now or later; "created" = only
	 * the servers this key created. The API replaces "created" by the ids
	 * when it reads the key for a request.
	 */
	serverIds: z.union([
		z.literal("*"),
		z.literal(API_KEY_CREATED_SERVERS),
		z.array(z.string().min(1).max(64)).min(1).max(API_KEY_MAX_SERVER_IDS),
	]),
});
export type ApiKeyScope = z.infer<typeof ApiKeyScopeSchema>;

/**
 * The scope a key is created or changed with: a key that creates, adopts or
 * sells servers never reaches the rest of the operator's servers.
 */
const ApiKeyScopeInputSchema = ApiKeyScopeSchema.refine(
	(scope) =>
		!(scope.createServers || scope.adoptServers || scope.partner) ||
		scope.serverIds === API_KEY_CREATED_SERVERS,
	{
		message:
			'A key that creates, adopts or sells servers needs serverIds "created"',
		path: ["serverIds"],
	}
);

/** Whether only an operator may give a key this scope. */
export function apiKeyScopeNeedsOperator(
	scope: Pick<
		ApiKeyScope,
		"adoptServers" | "createServers" | "partner" | "serverIds"
	>
): boolean {
	return (
		Boolean(scope.adoptServers) ||
		Boolean(scope.createServers) ||
		Boolean(scope.partner) ||
		scope.serverIds === API_KEY_CREATED_SERVERS
	);
}

/** Whether the key's scope covers `serverId` ("created", not yet replaced by ids, covers none). */
export function apiKeyCoversServer(
	scope: Pick<ApiKeyScope, "serverIds">,
	serverId: string
): boolean {
	return (
		scope.serverIds === "*" ||
		(Array.isArray(scope.serverIds) && scope.serverIds.includes(serverId))
	);
}

/**
 * Whether a request may take account-level actions (create a server, the
 * general AI assistant, leave a shared server). Sessions always may (no
 * scope); an API key only when it is an owner key scoped to every server,
 * so a narrow key can never act beyond the servers it names.
 */
export function apiKeyHasAccountScope(
	scope: Pick<ApiKeyScope, "ownerKey" | "serverIds"> | null | undefined
): boolean {
	return !scope || (scope.ownerKey && scope.serverIds === "*");
}

/**
 * Effective access of an API key request on one server: the user's live
 * `access` (null = no access) intersected with the key scope. Returns null
 * when the server is out of scope or nothing remains. An owner key whose
 * scope holds every permission acts as the owner; otherwise the result is
 * a `member` access (so owner-only routes stay closed) and owner-only
 * permissions are kept only for owner keys on owned servers.
 */
export function apiKeyAccess(
	access: ServerAccess | null,
	scope: ApiKeyScope,
	serverId: string
): ServerAccess | null {
	if (!(access && apiKeyCoversServer(scope, serverId))) {
		return null;
	}
	const isOwner = access.role === "owner";
	const ownerPowers = scope.ownerKey && isOwner;
	if (ownerPowers && PERMISSIONS.every((p) => scope.permissions.includes(p))) {
		return OWNER_ACCESS;
	}
	const held = new Set<Permission>(isOwner ? PERMISSIONS : access.permissions);
	const permissions = scope.permissions.filter(
		(permission) =>
			held.has(permission) &&
			(ownerPowers ||
				!(OWNER_ONLY_PERMISSIONS as readonly Permission[]).includes(permission))
	);
	return permissions.length > 0 ? { permissions, role: "member" } : null;
}

export const ApiKeyDtoSchema = z.object({
	createdAt: z.string(),
	enabled: z.boolean(),
	expiresAt: z.string().nullable(),
	id: z.string(),
	lastUsedAt: z.string().nullable(),
	name: z.string(),
	scope: ApiKeyScopeSchema,
	/** First API_KEY_START_CHARS characters, e.g. "agc_k3J9x2". */
	start: z.string().nullable(),
});
export type ApiKeyDto = z.infer<typeof ApiKeyDtoSchema>;

export const ApiKeysResponseSchema = z.object({
	keys: z.array(ApiKeyDtoSchema),
});
export type ApiKeysResponse = z.infer<typeof ApiKeysResponseSchema>;

export const CreateApiKeyInputSchema = z.object({
	/** null / omitted = never expires. */
	expiresInDays: z
		.number()
		.int()
		.min(1)
		.max(API_KEY_MAX_EXPIRES_DAYS)
		.nullable()
		.optional(),
	name: z.string().trim().min(1).max(API_KEY_NAME_MAX_CHARS),
	scope: ApiKeyScopeInputSchema,
});
export type CreateApiKeyInput = z.input<typeof CreateApiKeyInputSchema>;

export const CreateApiKeyResponseSchema = z.object({
	apiKey: ApiKeyDtoSchema,
	/** The full key, returned only in this response. */
	key: z.string(),
});
export type CreateApiKeyResponse = z.infer<typeof CreateApiKeyResponseSchema>;

export const UpdateApiKeyInputSchema = z
	.object({
		enabled: z.boolean().optional(),
		name: z.string().trim().min(1).max(API_KEY_NAME_MAX_CHARS).optional(),
		scope: ApiKeyScopeInputSchema.optional(),
	})
	// #197: a change of nothing is a mistake of the caller, not a server error.
	.refine(
		(input) =>
			input.enabled !== undefined ||
			input.name !== undefined ||
			input.scope !== undefined,
		{ message: "Send at least one of name, enabled or scope" }
	);
export type UpdateApiKeyInput = z.input<typeof UpdateApiKeyInputSchema>;

// ---------------------------------------------------------------------------
// WebSocket tickets
// ---------------------------------------------------------------------------

/** Tickets are single-use and expire after this. */
export const WS_TICKET_TTL_SECONDS = 30;
export const WS_TICKET_PREFIX = "wst_";
/** Random bytes behind a ticket (base64url). */
export const WS_TICKET_BYTES = 32;
/** Query parameter of the browser WS URL: `/api/servers/:id/ws?ticket=wst_…`. */
export const WS_TICKET_QUERY_PARAM = "ticket";

export const WsTicketInputSchema = z.object({
	serverId: z.string().min(1).max(64),
});
export type WsTicketInput = z.infer<typeof WsTicketInputSchema>;

export const WsTicketResponseSchema = z.object({
	expiresAt: z.string(),
	ticket: z.string(),
	/** Ready-to-use relative URL (`/api/servers/<id>/ws?ticket=…`). */
	url: z.string(),
});
export type WsTicketResponse = z.infer<typeof WsTicketResponseSchema>;
