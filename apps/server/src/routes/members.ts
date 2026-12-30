import { randomBytes } from "node:crypto";

import { ownerMemberDto, toInviteDto, toMemberDto } from "@alchemy/db/dto";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import {
	accessFor,
	CreateInviteInputSchema,
	grantablePermissionsFor,
	INVITE_TOKEN_BYTES,
	INVITE_TTL_MS,
	INVITE_WEB_PATH,
	normalizePermissions,
	SELF_MEMBER_ID,
	UpdateMemberInputSchema,
} from "@alchemy/shared/permissions";
import { Hono } from "hono";

import { inviteEmail } from "../lib/email";
import { badRequest, conflict, notFound, tooManyRequests } from "../lib/errors";
import { hashToken } from "../lib/tokens";
import { readJson } from "../lib/validate";
import { assertAccountScope, serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import {
	assertNotAlreadyIn,
	assertSeatFree,
	type InviteLean,
	type MemberLean,
	pendingInviteFilter,
	replacePendingInvites,
	revokeInvitesOf,
} from "../services/member-invites";
import {
	actorRole,
	assertCanGrant,
	assertCanManage,
	assertCanRevokeInvite,
	isManageable,
} from "../services/member-rules";
import {
	inviteForClient,
	memberForClient,
	permissionsForClient,
} from "../services/member-views";
import { disableChannelsOnRevoke } from "../services/notification-access";
import { disableSchedulesOnRevoke } from "../services/schedule-access";
import { requireUser } from "../services/session";
import { findUsers } from "../services/users";
import type { AppDeps, AppEnv } from "../types";
import { createMemberTransferRoutes } from "./member-transfer";

/**
 * `GET/POST/PATCH/DELETE /api/servers/:id/members*` (F5). The owner, or a
 * member holding `members` within the guard rails of
 * `services/member-rules.ts`; leaving is open to every member. The
 * ownership transfer routes are the owner's and the target's.
 */
export function createMemberRoutes(deps: AppDeps) {
	const { bus, config } = deps;
	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/members", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, "members");
		const [rows, invites] = await Promise.all([
			ServerMember.find({ serverId: toObjectId(serverId) })
				.sort({ createdAt: 1 })
				.lean<MemberLean[]>()
				.exec(),
			ServerInvite.find(pendingInviteFilter(serverId))
				.sort({ createdAt: -1 })
				.lean<InviteLean[]>()
				.exec(),
		]);
		// The owner is never a membership row (a stray one grants nothing).
		const members = rows.filter((m) => m.userId !== server.userId);
		const users = await findUsers([
			server.userId,
			...members.map((m) => m.userId),
			...invites.map((i) => i.invitedBy),
		]);
		const context = { callerId: user.id, ownerId: server.userId };
		return c.json({
			grantable: permissionsForClient(grantablePermissionsFor(access)),
			invites: invites.map((invite) =>
				inviteForClient(
					toInviteDto(invite, users.get(invite.invitedBy)?.name ?? "Owner"),
					access
				)
			),
			members: [
				memberForClient(
					ownerMemberDto(server, users.get(server.userId) ?? null),
					false
				),
				...members.map((m) =>
					memberForClient(
						toMemberDto(m, users.get(m.userId) ?? null),
						isManageable(access, m, context)
					)
				),
			],
		});
	});

	app.post("/:id/members/invites", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, "members");
		const input = await readJson(c, CreateInviteInputSchema);
		const email = input.email.toLowerCase();
		const permissions = normalizePermissions(input.permissions);
		if (permissions.length === 0) {
			throw badRequest("Grant at least one permission");
		}
		// A holder of `members` gives only permissions they hold themselves.
		assertCanGrant(access, permissions);
		if (email === user.email.toLowerCase()) {
			throw badRequest(
				server.userId === user.id
					? "You already own this server"
					: "You are already a member of this server"
			);
		}
		const wait = deps.limits.invites.take(user.id);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		await assertNotAlreadyIn(serverId, server.userId, email);
		const now = new Date();
		await replacePendingInvites(access, serverId, email, now);
		await assertSeatFree(server, now);
		const token = randomBytes(INVITE_TOKEN_BYTES).toString("base64url");
		const invite = await ServerInvite.create({
			email,
			expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
			invitedBy: user.id,
			permissions,
			serverId: toObjectId(serverId),
			status: "pending",
			tokenHash: hashToken(token),
		});
		const inviteUrl = `${config.publicWebUrl}${INVITE_WEB_PATH}/${token}`;
		const emailed = deps.email
			? await deps.email.send(
					await inviteEmail({
						inviterName: user.name || user.email,
						serverName: server.name,
						to: email,
						url: inviteUrl,
						webUrl: config.publicWebUrl,
					})
				)
			: false;
		await logActivity({
			message: `Invited ${email}`,
			metadata: {
				actorRole: actorRole(access),
				emailed,
				inviteId: invite._id.toString(),
				permissions,
			},
			serverId,
			type: "members.invited",
			userId: user.id,
		});
		return c.json(
			{
				emailed,
				invite: inviteForClient(
					toInviteDto(invite, user.name || user.email, now),
					access
				),
				inviteUrl,
			},
			201
		);
	});

	app.delete("/:id/members/invites/:inviteId", async (c) => {
		const { user } = c.var;
		const { access, serverId } = await serverFor(c, "members");
		const inviteId = c.req.param("inviteId");
		if (!isObjectIdString(inviteId)) {
			throw notFound("Invite not found");
		}
		const pending = await ServerInvite.findOne({
			_id: inviteId,
			serverId: toObjectId(serverId),
			status: "pending",
		})
			.lean<InviteLean>()
			.exec();
		if (!pending) {
			throw notFound("Invite not found");
		}
		assertCanRevokeInvite(access, pending.permissions);
		const invite = await ServerInvite.findOneAndUpdate(
			{ _id: inviteId, serverId: toObjectId(serverId), status: "pending" },
			{ $set: { status: "revoked" } },
			{ returnDocument: "after" }
		).exec();
		if (!invite) {
			throw notFound("Invite not found");
		}
		await logActivity({
			message: `Revoked the invite for ${invite.email}`,
			metadata: { actorRole: actorRole(access), inviteId },
			serverId,
			type: "members.invite_revoked",
			userId: user.id,
		});
		return c.json({ ok: true });
	});

	// Registered before `/:id/members/:memberId` (`transfer` is no membership id).
	app.route("/", createMemberTransferRoutes(deps));

	// ---- members -------------------------------------------------------------

	app.patch("/:id/members/:memberId", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, "members");
		const memberId = c.req.param("memberId");
		if (!isObjectIdString(memberId)) {
			throw notFound("Member not found");
		}
		const input = await readJson(c, UpdateMemberInputSchema);
		const current = await ServerMember.findOne({
			_id: memberId,
			serverId: toObjectId(serverId),
		})
			.lean<MemberLean>()
			.exec();
		if (!current) {
			throw notFound("Member not found");
		}
		// Never the owner, never yourself, never a member holding more than you.
		assertCanManage(access, current, {
			action: "edit",
			callerId: user.id,
			ownerId: server.userId,
		});
		// Exactly what was sent, for every client: a permission the caller
		// did not name is never kept behind their back.
		const permissions = normalizePermissions(input.permissions);
		assertCanGrant(access, permissions);
		// Only if the permissions are still the ones that were checked.
		const member = await ServerMember.findOneAndUpdate(
			{
				_id: memberId,
				permissions: current.permissions,
				serverId: toObjectId(serverId),
			},
			{ $set: { permissions } },
			{ returnDocument: "after" }
		)
			.lean<MemberLean>()
			.exec();
		if (!member) {
			throw conflict(
				"This member was changed by someone else; reload and try again"
			);
		}
		const next = accessFor("member", permissions);
		bus.publishAccess(serverId, member.userId, next);
		// v3 H6: schedules the member can no longer run stop now.
		await disableSchedulesOnRevoke(deps, {
			access: next,
			actorId: user.id,
			serverId,
			userId: member.userId,
		});
		// Their notification channels stop once they no longer manage settings.
		await disableChannelsOnRevoke({
			access: next,
			actorId: user.id,
			serverId,
			userId: member.userId,
		});
		// Invites they sent that they could no longer send are revoked.
		await revokeInvitesOf({
			access: next,
			actorId: user.id,
			inviterId: member.userId,
			serverId,
		});
		const users = await findUsers([member.userId]);
		await logActivity({
			message: `Updated permissions of ${users.get(member.userId)?.email ?? "a member"}`,
			metadata: {
				actorRole: actorRole(access),
				memberUserId: member.userId,
				permissions,
				previousPermissions: normalizePermissions(current.permissions),
			},
			serverId,
			type: "members.updated",
			userId: user.id,
		});
		return c.json(
			memberForClient(
				toMemberDto(member, users.get(member.userId) ?? null),
				isManageable(access, member, {
					callerId: user.id,
					ownerId: server.userId,
				})
			)
		);
	});

	/**
	 * The owner or a holder of `members` removes a member, or a member
	 * leaves (their own row, by id or as `me`).
	 */
	app.delete("/:id/members/:memberId", async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, null);
		const memberId = c.req.param("memberId");
		const self = memberId === SELF_MEMBER_ID;
		if (!(self || isObjectIdString(memberId))) {
			throw notFound("Member not found");
		}
		const member = await ServerMember.findOne(
			self
				? { serverId: toObjectId(serverId), userId: user.id }
				: { _id: memberId, serverId: toObjectId(serverId) }
		)
			.lean<MemberLean>()
			.exec();
		if (!member) {
			throw notFound("Member not found");
		}
		if (member.userId === server.userId) {
			// The owner is never a member: nobody removes them and they cannot
			// leave (a row of theirs grants nothing and is never listed).
			throw notFound("Member not found");
		}
		const leaving = member.userId === user.id;
		if (leaving) {
			assertAccountScope(c.var.principal?.scope, "leave a server");
		} else {
			assertCanManage(access, member, {
				action: "remove",
				callerId: user.id,
				ownerId: server.userId,
			});
		}
		// First: a server offered to them is no longer on offer, so an accept
		// that comes later finds nothing. One that already won made them the
		// owner, and the owner is never removed.
		await GameServer.updateOne(
			{ _id: server._id, "ownershipTransfer.toUserId": member.userId },
			{ $set: { ownershipTransfer: null } }
		).exec();
		const nowOwner = await GameServer.exists({
			_id: server._id,
			userId: member.userId,
		}).exec();
		if (nowOwner) {
			throw conflict(
				"This member has just become the owner of the server",
				"invalid_state"
			);
		}
		await ServerMember.deleteOne({ _id: member._id }).exec();
		bus.publishAccess(serverId, member.userId, null);
		await disableSchedulesOnRevoke(deps, {
			access: null,
			actorId: user.id,
			serverId,
			userId: member.userId,
		});
		await disableChannelsOnRevoke({
			access: null,
			actorId: user.id,
			serverId,
			userId: member.userId,
		});
		await revokeInvitesOf({
			access: null,
			actorId: user.id,
			inviterId: member.userId,
			serverId,
		});
		const users = await findUsers([member.userId]);
		await logActivity({
			message: leaving
				? `${users.get(member.userId)?.email ?? "A member"} left the server`
				: `Removed ${users.get(member.userId)?.email ?? "a member"}`,
			metadata: {
				actorRole: actorRole(access),
				memberUserId: member.userId,
			},
			serverId,
			type: leaving ? "members.left" : "members.removed",
			userId: user.id,
		});
		return c.json({ ok: true });
	});

	return app;
}
