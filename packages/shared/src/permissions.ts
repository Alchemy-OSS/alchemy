import { z } from "zod";

/**
 * Sub-users (F5). A game server has exactly one owner (the user who created
 * and pays for it) and any number of members invited by email. Members hold
 * a subset of {@link GRANTABLE_PERMISSIONS}; owners implicitly hold every
 * permission in {@link PERMISSIONS}, including the owner-only ones.
 *
 * The control plane enforces these on every `/api/servers/:id/*` route, on
 * the browser WebSocket (per frame) and on the AI assistant's tools (tools
 * the caller may not use are not offered to the model at all). Clients use
 * {@link hasPermission} only to hide UI; it is never a security boundary
 * there.
 */

export const PERMISSIONS = [
	/** See console scrollback and live console lines (REST + WS). */
	"console.read",
	/** Send console commands (REST, WS `command` frame, AI `runConsoleCommand`). */
	"console.write",
	/** start / stop / restart / kill, hibernate, wake, reinstall. */
	"power",
	/** List, read, download files. */
	"files.read",
	/** Write, upload, rename, copy, delete, chmod, compress, extract, pull. */
	"files.write",
	/** List, create, restore, delete backups. */
	"backups",
	/** Rename the server, startup variables, auto-hibernate, auto-wake. */
	"settings",
	/** Scheduled tasks CRUD + run now. */
	"schedules",
	/** Player list + player actions (kick/ban/op/whitelist …). */
	"players",
	/** Modrinth search / install / remove, workshop variables. */
	"mods",
	/**
	 * Manage members: list members and invites, invite, revoke an invite,
	 * change a member's permissions, remove a member. Limited by the guard
	 * rails of {@link canGrantPermissions} and {@link canManageMember}.
	 */
	"members",
	/** Plan change, checkout, subscription. Owner only, never grantable. */
	"billing",
	/** Delete the server. Owner only, never grantable. */
	"delete",
] as const;

export const PermissionSchema = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof PermissionSchema>;

/** Permissions that can never be granted to a member. */
export const OWNER_ONLY_PERMISSIONS = [
	"billing",
	"delete",
] as const satisfies readonly Permission[];
export type OwnerOnlyPermission = (typeof OWNER_ONLY_PERMISSIONS)[number];

/** Permissions an owner may grant to members. */
export const GRANTABLE_PERMISSIONS = [
	"console.read",
	"console.write",
	"power",
	"files.read",
	"files.write",
	"backups",
	"settings",
	"schedules",
	"players",
	"mods",
	"members",
] as const satisfies readonly Exclude<Permission, OwnerOnlyPermission>[];

export const GrantablePermissionSchema = z.enum(GRANTABLE_PERMISSIONS);
export type GrantablePermission = z.infer<typeof GrantablePermissionSchema>;

/**
 * Permissions implied by another permission. Granting a key always grants
 * its values too (normalized by {@link normalizePermissions}): writing
 * without reading makes no sense for the console or the file manager.
 */
export const IMPLIED_PERMISSIONS: Partial<
	Record<GrantablePermission, readonly GrantablePermission[]>
> = {
	"console.write": ["console.read"],
	"files.write": ["files.read"],
	mods: ["files.read"],
	players: ["console.read"],
};

export const PERMISSION_LABELS: Record<
	Permission,
	{ description: string; label: string }
> = {
	backups: {
		description: "Create, restore and delete backups",
		label: "Backups",
	},
	billing: { description: "Change plan and manage payment", label: "Billing" },
	"console.read": {
		description: "View the live console",
		label: "View console",
	},
	"console.write": {
		description: "Send console commands",
		label: "Run commands",
	},
	delete: { description: "Delete the server and its data", label: "Delete" },
	"files.read": {
		description: "Browse and download files",
		label: "View files",
	},
	"files.write": {
		description: "Edit, upload and delete files",
		label: "Edit files",
	},
	members: {
		description: "Invite and remove members and change what they can do",
		label: "Manage members",
	},
	mods: {
		description: "Install and remove mods, plugins and maps",
		label: "Mods",
	},
	players: {
		description: "Kick, ban, op and whitelist players",
		label: "Players",
	},
	power: {
		description: "Start, stop, restart, hibernate and wake",
		label: "Power",
	},
	schedules: {
		description: "Create and run scheduled tasks",
		label: "Schedules",
	},
	settings: {
		description: "Rename, startup variables, auto-hibernate and auto-wake",
		label: "Settings",
	},
};

export const MemberRoleSchema = z.enum(["owner", "member"]);
export type MemberRole = z.infer<typeof MemberRoleSchema>;

/** What the calling user may do on a server (`GameServerDto.access`). */
export const ServerAccessSchema = z.object({
	/** Effective permissions (owners: every entry of PERMISSIONS). */
	permissions: z.array(PermissionSchema),
	role: MemberRoleSchema,
});
export type ServerAccess = z.infer<typeof ServerAccessSchema>;

/** Access of the server owner. */
export const OWNER_ACCESS: ServerAccess = {
	permissions: [...PERMISSIONS],
	role: "owner",
};

/**
 * Deduplicate, expand implied permissions, drop anything not grantable and
 * return them in canonical (GRANTABLE_PERMISSIONS) order.
 */
export function normalizePermissions(
	permissions: readonly string[]
): GrantablePermission[] {
	const grantable = new Set<string>(GRANTABLE_PERMISSIONS);
	const set = new Set<GrantablePermission>();
	for (const permission of permissions) {
		if (!grantable.has(permission)) {
			continue;
		}
		const typed = permission as GrantablePermission;
		set.add(typed);
		for (const implied of IMPLIED_PERMISSIONS[typed] ?? []) {
			set.add(implied);
		}
	}
	return GRANTABLE_PERMISSIONS.filter((permission) => set.has(permission));
}

/** Effective access for a role + granted member permissions. */
export function accessFor(
	role: MemberRole,
	granted: readonly string[] = []
): ServerAccess {
	if (role === "owner") {
		return OWNER_ACCESS;
	}
	return { permissions: normalizePermissions(granted), role: "member" };
}

/** Whether `access` includes `permission`. Owners hold everything. */
export function hasPermission(
	access: ServerAccess | null | undefined,
	permission: Permission
): boolean {
	if (!access) {
		return false;
	}
	if (access.role === "owner") {
		return true;
	}
	return access.permissions.includes(permission);
}

/** Whether `access` includes every permission in `permissions`. */
export function hasAllPermissions(
	access: ServerAccess | null | undefined,
	permissions: readonly Permission[]
): boolean {
	return permissions.every((permission) => hasPermission(access, permission));
}

// ---------------------------------------------------------------------------
// Manage members (`members`): who may grant what to whom
// ---------------------------------------------------------------------------

/**
 * Permissions `access` may hand out. The owner: every grantable one. A
 * member holding `members`: the grantable ones they hold themselves.
 * Anyone else: none. `billing` and `delete` are never in the result.
 */
export function grantablePermissionsFor(
	access: ServerAccess | null | undefined
): GrantablePermission[] {
	if (!access) {
		return [];
	}
	if (access.role === "owner") {
		return [...GRANTABLE_PERMISSIONS];
	}
	if (!access.permissions.includes("members")) {
		return [];
	}
	const held = new Set<string>(access.permissions);
	return GRANTABLE_PERMISSIONS.filter((permission) => held.has(permission));
}

/**
 * Whether `access` may grant `requested` (an invite, or a member's new
 * permissions): every requested permission, with the ones it implies,
 * must be grantable by `access`. An empty request and one that names
 * anything not grantable (`billing`, `delete`, unknown names) are refused.
 */
export function canGrantPermissions(
	access: ServerAccess | null | undefined,
	requested: readonly string[]
): boolean {
	const grantable = new Set<string>(GRANTABLE_PERMISSIONS);
	if (requested.some((permission) => !grantable.has(permission))) {
		return false;
	}
	const normalized = normalizePermissions(requested);
	if (normalized.length === 0) {
		return false;
	}
	const allowed = new Set<string>(grantablePermissionsFor(access));
	return normalized.every((permission) => allowed.has(permission));
}

/**
 * Whether `access` may edit or remove a member (or revoke an invite)
 * holding `targetPermissions`: the owner always, a holder of `members`
 * only when the target's permissions are a subset of their own.
 */
export function canManageMember(
	access: ServerAccess | null | undefined,
	targetPermissions: readonly string[]
): boolean {
	if (!access) {
		return false;
	}
	if (access.role === "owner") {
		return true;
	}
	if (!access.permissions.includes("members")) {
		return false;
	}
	const allowed = new Set<string>(grantablePermissionsFor(access));
	return normalizePermissions(targetPermissions).every((permission) =>
		allowed.has(permission)
	);
}

/**
 * `access` as a client that does not know the `members` permission can
 * parse it (see the `members-admin` client capability in `api.ts`).
 */
export function accessWithoutMembers(access: ServerAccess): ServerAccess {
	if (!access.permissions.includes("members")) {
		return access;
	}
	return {
		...access,
		permissions: access.permissions.filter(
			(permission) => permission !== "members"
		),
	};
}

/** `permissions` without `members`, for clients that cannot parse it. */
export function withoutMembersPermission<T extends string>(
	permissions: readonly T[]
): T[] {
	return permissions.filter((permission) => permission !== "members");
}

/** `access` of a DTO from an older API that predates sub-users is the owner's. */
export function serverAccess(server: {
	access?: ServerAccess | undefined;
}): ServerAccess {
	return server.access ?? OWNER_ACCESS;
}

/**
 * Permission required per AI assistant tool (apps/server/src/routes/ai-tools.ts).
 * The route builds the tool set from this map and omits every tool the
 * caller lacks. New tools MUST be added here.
 */
export const AI_TOOL_PERMISSIONS: Record<string, Permission> = {
	getStats: "console.read",
	listFiles: "files.read",
	listPlayers: "players",
	listSchedules: "schedules",
	power: "power",
	readConsole: "console.read",
	/** v7 P1: one stored crash incident (console tail, crash report, matched causes). */
	readCrashIncident: "console.read",
	readFile: "files.read",
	runConsoleCommand: "console.write",
	/** v7 P7: `fs.search` over the server's files. */
	searchFiles: "files.read",
	searchMods: "mods",
	writeFile: "files.write",
};

// ---------------------------------------------------------------------------
// Members + invitations DTOs
// ---------------------------------------------------------------------------

/** Max members (accepted + pending invites) per server. */
export const MAX_MEMBERS_PER_SERVER = 20;
/** Invitations expire after 7 days. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Bytes of randomness in an invite token (base64url encoded in the link). */
export const INVITE_TOKEN_BYTES = 32;
/** Web route of the accept page; the token is the last segment. */
export const INVITE_WEB_PATH = "/invite";
/**
 * `:memberId` alias for the caller's own membership, so a member can leave
 * (`DELETE /api/servers/:id/members/me`) without listing the members, which
 * needs the owner or the `members` permission.
 */
export const SELF_MEMBER_ID = "me";

/** An accepted member (or the owner, listed first with role "owner"). */
export const MemberDtoSchema = z.object({
	/** When the invite was accepted (owner: server creation). */
	createdAt: z.string(),
	email: z.string(),
	/** Membership id (not the user id). */
	id: z.string(),
	image: z.string().nullable(),
	/**
	 * Whether the caller may edit or remove this entry. Absent from older
	 * APIs, where only the owner sees the list (read as true for members).
	 */
	manageable: z.boolean().optional(),
	name: z.string(),
	permissions: z.array(GrantablePermissionSchema),
	role: MemberRoleSchema,
	userId: z.string(),
});
export type MemberDto = z.infer<typeof MemberDtoSchema>;

export const InviteStatusSchema = z.enum([
	"pending",
	"accepted",
	"revoked",
	"expired",
]);
export type InviteStatus = z.infer<typeof InviteStatusSchema>;

export const InviteDtoSchema = z.object({
	createdAt: z.string(),
	email: z.string(),
	expiresAt: z.string(),
	id: z.string(),
	/** Name of the user who sent it. */
	invitedBy: z.string(),
	/** Whether the caller may revoke it. Absent from older APIs (read as true). */
	manageable: z.boolean().optional(),
	permissions: z.array(GrantablePermissionSchema),
	status: InviteStatusSchema,
});
export type InviteDto = z.infer<typeof InviteDtoSchema>;

export const MembersResponseSchema = z.object({
	/**
	 * Permissions the caller may hand out. Absent from older APIs, where
	 * only the owner sees the list (read as every grantable permission).
	 */
	grantable: z.array(GrantablePermissionSchema).optional(),
	invites: z.array(InviteDtoSchema),
	/** The owner first, then accepted members by createdAt. */
	members: z.array(MemberDtoSchema),
});
export type MembersResponse = z.infer<typeof MembersResponseSchema>;

const PermissionListInput = z
	.array(GrantablePermissionSchema)
	.min(1)
	.max(GRANTABLE_PERMISSIONS.length);

export const CreateInviteInputSchema = z.object({
	email: z.string().trim().toLowerCase().email().max(254),
	permissions: PermissionListInput,
});
export type CreateInviteInput = z.infer<typeof CreateInviteInputSchema>;

export const CreateInviteResponseSchema = z.object({
	invite: InviteDtoSchema,
	/**
	 * Absolute accept link (`${PUBLIC_WEB_URL}/invite/<token>`). Returned once,
	 * only to the owner who created it (the control plane stores a sha256 of
	 * the token). Also emailed when an email transport is configured.
	 */
	inviteUrl: z.string(),
});
export type CreateInviteResponse = z.infer<typeof CreateInviteResponseSchema>;

export const UpdateMemberInputSchema = z.object({
	permissions: PermissionListInput,
});
export type UpdateMemberInput = z.infer<typeof UpdateMemberInputSchema>;

/** `GET /api/invites/:token` — what the accept page shows before accepting. */
export const InvitePreviewSchema = z.object({
	email: z.string(),
	expiresAt: z.string(),
	gameId: z.string(),
	invitedBy: z.string(),
	permissions: z.array(GrantablePermissionSchema),
	serverName: z.string(),
	status: InviteStatusSchema,
});
export type InvitePreview = z.infer<typeof InvitePreviewSchema>;

export const AcceptInviteResponseSchema = z.object({
	serverId: z.string(),
});
export type AcceptInviteResponse = z.infer<typeof AcceptInviteResponseSchema>;

// ---------------------------------------------------------------------------
// Ownership transfer
// ---------------------------------------------------------------------------

/** A pending transfer expires like an invite (7 days). */
export const TRANSFER_TTL_MS = INVITE_TTL_MS;
/** Last path segment of the transfer routes (never a membership id). */
export const TRANSFER_SEGMENT = "transfer";

/**
 * The owner hands the server to an accepted member, who accepts while
 * signed in. Until then nothing changes and the owner can cancel. The old
 * owner becomes a member with every grantable permission.
 *
 *   GET    /api/servers/:id/members/transfer         -> OwnershipTransferResponse (owner and target see it)
 *   POST   /api/servers/:id/members/transfer         StartTransferInput -> OwnershipTransferResponse (owner, session only)
 *   DELETE /api/servers/:id/members/transfer         -> { ok } (owner cancels, target declines)
 *   POST   /api/servers/:id/members/transfer/accept  -> AcceptTransferResponse (target, session only)
 */
export const OwnershipTransferDtoSchema = z.object({
	expiresAt: z.string(),
	/** Name of the owner who started it. */
	fromName: z.string(),
	fromUserId: z.string(),
	startedAt: z.string(),
	toEmail: z.string(),
	toName: z.string(),
	toUserId: z.string(),
});
export type OwnershipTransferDto = z.infer<typeof OwnershipTransferDtoSchema>;

export const OwnershipTransferResponseSchema = z.object({
	/**
	 * Owner only: why this server cannot be handed over right now (for
	 * example it is paid with the owner's subscription). Null when it can.
	 */
	blocked: z.string().nullable().optional(),
	/** The pending transfer, for the owner and the target; null otherwise. */
	transfer: OwnershipTransferDtoSchema.nullable(),
});
export type OwnershipTransferResponse = z.infer<
	typeof OwnershipTransferResponseSchema
>;

export const StartTransferInputSchema = z.object({
	/** The server's name, typed by the owner to confirm. */
	confirmName: z.string().max(200),
	/** Membership id of the accepted member who receives the server. */
	memberId: z.string().min(1).max(64),
});
export type StartTransferInput = z.infer<typeof StartTransferInputSchema>;

export const AcceptTransferResponseSchema = z.object({
	serverId: z.string(),
});
export type AcceptTransferResponse = z.infer<
	typeof AcceptTransferResponseSchema
>;
