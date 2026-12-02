import {
	accessFor,
	canGrantPermissions,
	canManageMember,
	type GrantablePermission,
	grantablePermissionsFor,
	hasPermission,
	PERMISSION_LABELS,
	type ServerAccess,
} from "@alchemy/shared/permissions";

import { forbidden } from "../lib/errors";

/**
 * Guard rails of the `members` permission ("Manage members"). The owner
 * may do everything here; a member holding `members` only within their own
 * permissions. Every route of `routes/members.ts` goes through these, the
 * web only hides what they refuse.
 */

/** "owner" for the real owner (or a full owner API key), "member" otherwise. */
export function actorRole(access: ServerAccess): "member" | "owner" {
	return access.role === "owner" ? "owner" : "member";
}

/** Labels of the requested permissions the caller may not hand out. */
export function notGrantable(
	access: ServerAccess,
	requested: readonly GrantablePermission[]
): string[] {
	const allowed = new Set<string>(grantablePermissionsFor(access));
	return requested
		.filter((permission) => !allowed.has(permission))
		.map((permission) => PERMISSION_LABELS[permission].label);
}

/**
 * Throw 403 unless the caller may grant `requested` (already normalized):
 * a holder of `members` grants only permissions they hold themselves.
 */
export function assertCanGrant(
	access: ServerAccess,
	requested: readonly GrantablePermission[]
): void {
	if (canGrantPermissions(access, requested)) {
		return;
	}
	const missing = notGrantable(access, requested);
	throw forbidden(
		missing.length > 0
			? `You can only give permissions you have yourself (not ${missing.join(", ")})`
			: "You can only give permissions you have yourself"
	);
}

export interface MemberTarget {
	permissions: readonly string[];
	userId: string;
}

/**
 * Why the caller may not edit or remove `target`, or null when they may.
 * Never the owner, never a member holding more than the caller. Editing
 * your own entry is refused for everyone (`action` "edit"); removing your
 * own entry is leaving and is handled by the route before this.
 */
export function manageRefusal(
	access: ServerAccess,
	target: MemberTarget,
	context: { action: "edit" | "remove"; callerId: string; ownerId: string }
): string | null {
	if (!hasPermission(access, "members")) {
		return `You don't have the ${PERMISSION_LABELS.members.label} permission`;
	}
	if (target.userId === context.ownerId) {
		return "The owner cannot be changed or removed";
	}
	if (context.action === "edit" && target.userId === context.callerId) {
		return "You cannot change your own permissions";
	}
	if (!canManageMember(access, target.permissions)) {
		return "This member has permissions you don't have, so only the owner or someone with those permissions can change or remove them";
	}
	return null;
}

/** Throw 403 with {@link manageRefusal}'s reason. */
export function assertCanManage(
	access: ServerAccess,
	target: MemberTarget,
	context: { action: "edit" | "remove"; callerId: string; ownerId: string }
): void {
	const refusal = manageRefusal(access, target, context);
	if (refusal) {
		throw forbidden(refusal);
	}
}

/** Whether the members list shows the caller's controls for `target`. */
export function isManageable(
	access: ServerAccess,
	target: MemberTarget,
	context: { callerId: string; ownerId: string }
): boolean {
	return (
		target.userId !== context.callerId &&
		manageRefusal(access, target, { ...context, action: "edit" }) === null
	);
}

/**
 * Throw 403 unless the caller may revoke (or replace) an invite carrying
 * `permissions`: a holder only when they are a subset of their own.
 */
export function assertCanRevokeInvite(
	access: ServerAccess,
	permissions: readonly string[]
): void {
	if (!canManageMember(access, permissions)) {
		throw forbidden(
			"This invite gives permissions you don't have, so only the owner or someone with those permissions can revoke it"
		);
	}
}

/**
 * Pending invites sent by a member that they could no longer send with
 * `access` (their new access; null when they were removed): those must be
 * revoked, or a demoted admin's old invite would still hand out more than
 * they hold.
 */
export function invitesToRevoke<T extends { permissions: readonly string[] }>(
	access: ServerAccess | null,
	invites: readonly T[]
): T[] {
	return invites.filter(
		(invite) => !(access && canManageMember(access, invite.permissions))
	);
}

/**
 * Whether the sender of a pending invite could still send it: the server's
 * owner always, a member only while they hold `members` and every
 * permission the invite gives (`inviter` is their membership row now, null
 * when they are no longer a member). Checked again when an invite is
 * accepted, so an invite never outlives the rights of whoever sent it.
 */
export function inviterMayStillInvite(
	ownerId: string,
	inviter: { permissions: readonly string[]; userId: string } | null,
	invite: { invitedBy: string; permissions: readonly string[] }
): boolean {
	if (invite.invitedBy === ownerId) {
		return true;
	}
	if (!inviter || inviter.userId !== invite.invitedBy) {
		return false;
	}
	return canGrantPermissions(
		accessFor("member", inviter.permissions),
		invite.permissions
	);
}
