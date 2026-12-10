import { inviteStatus } from "@alchemy/db/dto";
import { toObjectId } from "@alchemy/db/ids";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	ServerInvite,
	type ServerInviteFields,
} from "@alchemy/db/models/server-invite.model";
import {
	ServerMember,
	type ServerMemberFields,
} from "@alchemy/db/models/server-member.model";
import {
	MAX_MEMBERS_PER_SERVER,
	type ServerAccess,
} from "@alchemy/shared/permissions";

import { badRequest, conflict, forbidden } from "../lib/errors";
import { logActivity } from "./activity";
import { assertCanRevokeInvite, invitesToRevoke } from "./member-rules";
import { memberRowsFilter } from "./ownership-transfer";
import { findUserByEmail } from "./users";

/**
 * Invites and seats of a server's members (`routes/members.ts`): pending
 * invites, the seat cap, and the invites a member can no longer send.
 */

export type MemberLean = ServerMemberFields & {
	_id: { toString: () => string };
};
export type InviteLean = ServerInviteFields & {
	_id: { toString: () => string };
};

/** Pending, unexpired invites of a server. */
export function pendingInviteFilter(serverId: string, now = new Date()) {
	return {
		expiresAt: { $gt: now },
		serverId: toObjectId(serverId),
		status: "pending" as const,
	};
}

/**
 * Revoke the pending invites `inviterId` sent that they could no longer
 * send with `access` (null: they were removed). Returns how many.
 */
export async function revokeInvitesOf(input: {
	access: ServerAccess | null;
	actorId: string;
	inviterId: string;
	serverId: string;
}): Promise<number> {
	const pending = await ServerInvite.find({
		invitedBy: input.inviterId,
		serverId: toObjectId(input.serverId),
		status: "pending",
	})
		.lean<InviteLean[]>()
		.exec();
	const stale = invitesToRevoke(input.access, pending);
	if (stale.length === 0) {
		return 0;
	}
	const inviteIds = stale.map((invite) => invite._id.toString());
	await ServerInvite.updateMany(
		{ _id: { $in: inviteIds }, status: "pending" },
		{ $set: { status: "revoked" } }
	).exec();
	await logActivity({
		message: `Revoked ${stale.length} pending invite${stale.length === 1 ? "" : "s"} sent by a member who can no longer give those permissions`,
		metadata: {
			inviteIds,
			inviterId: input.inviterId,
			reason: "inviter_lost_permission",
		},
		serverId: input.serverId,
		type: "members.invite_revoked",
		userId: input.actorId,
	});
	return stale.length;
}

/** Throw when the address belongs to the owner or to a member already. */
export async function assertNotAlreadyIn(
	serverId: string,
	ownerId: string,
	email: string
): Promise<void> {
	const existingUser = await findUserByEmail(email);
	if (!existingUser) {
		return;
	}
	if (existingUser.id === ownerId) {
		throw badRequest("That user owns this server");
	}
	const isMember = await ServerMember.exists({
		serverId: toObjectId(serverId),
		userId: existingUser.id,
	}).exec();
	if (isMember) {
		throw conflict("That user is already a member", "already_member");
	}
}

/**
 * A new invite for the same address replaces (revokes) the old one, which
 * a holder of `members` may only do to an invite they could revoke.
 */
export async function replacePendingInvites(
	access: ServerAccess,
	serverId: string,
	email: string,
	now: Date
): Promise<void> {
	const filter = {
		email,
		serverId: toObjectId(serverId),
		status: "pending" as const,
	};
	const replaced = await ServerInvite.find(filter).lean<InviteLean[]>().exec();
	for (const old of replaced) {
		if (inviteStatus(old, now) === "pending") {
			assertCanRevokeInvite(access, old.permissions);
		}
	}
	if (replaced.length === 0) {
		return;
	}
	// Only the invites that were checked, never one created in between.
	await ServerInvite.updateMany(
		{ ...filter, _id: { $in: replaced.map((old) => old._id) } },
		{ $set: { status: "revoked" } }
	).exec();
}

/** The cap of 20 members and pending invites per server. */
export async function assertSeatFree(
	server: { _id: GameServerDoc["_id"]; userId: string },
	now: Date
): Promise<void> {
	const [members, invites] = await Promise.all([
		ServerMember.countDocuments(memberRowsFilter(server)).exec(),
		ServerInvite.countDocuments(
			pendingInviteFilter(server._id.toString(), now)
		).exec(),
	]);
	if (members + invites >= MAX_MEMBERS_PER_SERVER) {
		throw forbidden(
			`A server can have at most ${MAX_MEMBERS_PER_SERVER} members and pending invites`
		);
	}
}
