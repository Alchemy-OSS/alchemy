import {
	canManageMember,
	type GrantablePermission,
	type InviteDto,
	type MemberDto,
	type ServerAccess,
	withoutMembersPermission,
} from "@alchemy/shared/permissions";

import { currentClientCapabilities } from "../lib/client-capabilities";

/**
 * Members and invites as the calling client can parse them: a client
 * without the `members-admin` capability never sees the `members`
 * permission (`routes/members.ts`).
 */

/** Whether the calling client parses the `members` permission. */
function clientKnowsMembers(): boolean {
	return currentClientCapabilities().has("members-admin");
}

/** A permission list as the calling client can parse it. */
export function permissionsForClient(
	permissions: GrantablePermission[]
): GrantablePermission[] {
	return clientKnowsMembers()
		? permissions
		: withoutMembersPermission(permissions);
}

export function memberForClient(
	dto: MemberDto,
	manageable: boolean
): MemberDto {
	return {
		...dto,
		manageable,
		permissions: permissionsForClient(dto.permissions),
	};
}

export function inviteForClient(
	dto: InviteDto,
	access: ServerAccess
): InviteDto {
	return {
		...dto,
		// Checked on the stored permissions, before any are hidden.
		manageable: canManageMember(access, dto.permissions),
		permissions: permissionsForClient(dto.permissions),
	};
}
