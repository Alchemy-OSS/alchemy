import { randomBytes } from "node:crypto";

import {
	inviteStatus,
	ownerMemberDto,
	toInviteDto,
	toMemberDto,
	type UserSummary,
} from "@alchemy/db/dto";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	ServerInvite,
	type ServerInviteFields,
} from "@alchemy/db/models/server-invite.model";
import {
	ServerMember,
	type ServerMemberFields,
} from "@alchemy/db/models/server-member.model";
import {
	accessFor,
	CreateInviteInputSchema,
	canManageMember,
	type GrantablePermission,
	grantablePermissionsFor,
	INVITE_TOKEN_BYTES,
	INVITE_TTL_MS,
	INVITE_WEB_PATH,
	type InviteDto,
	MAX_MEMBERS_PER_SERVER,
	type MemberDto,
	normalizePermissions,
	SELF_MEMBER_ID,
	type ServerAccess,
	StartTransferInputSchema,
	TRANSFER_SEGMENT,
	UpdateMemberInputSchema,
	withoutMembersPermission,
} from "@alchemy/shared/permissions";
import { Hono } from "hono";

import { currentClientCapabilities } from "../lib/client-capabilities";
import { inviteEmail, transferEmail } from "../lib/email";
import {
	badRequest,
	conflict,
	forbidden,
	notFound,
	tooManyRequests,
} from "../lib/errors";
import { hashToken } from "../lib/tokens";
import { readJson } from "../lib/validate";
import { assertAccountScope, serverFor } from "../services/access";
import { assertConsent, deletionPending } from "../services/account-state";
import { logActivity } from "../services/activity";
import {
	actorRole,
	assertCanGrant,
	assertCanManage,
	assertCanRevokeInvite,
	invitesToRevoke,
	isManageable,
} from "../services/member-rules";
import { disableChannelsOnRevoke } from "../services/notification-access";
import {
	applyOwnershipTransfer,
	assertBelowServerLimit,
	invalidTransferTarget,
	memberRowsFilter,
	nameConfirmed,
	newTransfer,
	noTransferForCaller,
	pendingTransfer,
	toTransferDto,
	transferableStatus,
	transferBillingDecision,
	transferBlocked,
	transferUnavailable,
} from "../services/ownership-transfer";
import { disableSchedulesOnRevoke } from "../services/schedule-access";
import { requireUser, sessionRequired } from "../services/session";
import { findUser, findUserByEmail, findUsers } from "../services/users";
import type { AppDeps, AppEnv } from "../types";

type MemberLean = ServerMemberFields & { _id: { toString: () => string } };
type InviteLean = ServerInviteFields & { _id: { toString: () => string } };

/** Pending, unexpired invites of a server. */
function pendingInviteFilter(serverId: string, now = new Date()) {
	return {
		expiresAt: { $gt: now },
		serverId: toObjectId(serverId),
		status: "pending" as const,
	};
}

/** Whether the calling client parses the `members` permission. */
function clientKnowsMembers(): boolean {
	return currentClientCapabilities().has("members-admin");
}

/** A permission list as the calling client can parse it. */
function permissionsForClient(
	permissions: GrantablePermission[]
): GrantablePermission[] {
	return clientKnowsMembers()
		? permissions
		: withoutMembersPermission(permissions);
}

function memberForClient(dto: MemberDto, manageable: boolean): MemberDto {
	return {
		...dto,
		manageable,
		permissions: permissionsForClient(dto.permissions),
	};
}

function inviteForClient(dto: InviteDto, access: ServerAccess): InviteDto {
	return {
		...dto,
		// Checked on the stored permissions, before any are hidden.
		manageable: canManageMember(access, dto.permissions),
		permissions: permissionsForClient(dto.permissions),
	};
}

/**
 * Revoke the pending invites `inviterId` sent that they could no longer
 * send with `access` (null: they were removed). Returns how many.
 */
async function revokeInvitesOf(input: {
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
async function assertNotAlreadyIn(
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
async function replacePendingInvites(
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
async function assertSeatFree(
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

/**
 * The accepted member a transfer is started for, with their account. 404
 * for an unknown membership, 409 for someone who cannot receive a server.
 */
async function findTransferTarget(
	serverId: string,
	ownerId: string,
	memberId: string
): Promise<{ member: MemberLean; target: UserSummary }> {
	if (!isObjectIdString(memberId)) {
		throw notFound("Member not found");
	}
	const member = await ServerMember.findOne({
		_id: memberId,
		serverId: toObjectId(serverId),
	})
		.lean<MemberLean>()
		.exec();
	if (!member) {
		throw notFound("Member not found");
	}
	if (member.userId === ownerId) {
		throw invalidTransferTarget("You already own this server");
	}
	const target = await findUser(member.userId);
	if (!target) {
		throw invalidTransferTarget("That member's account no longer exists");
	}
	if (await deletionPending(member.userId)) {
		throw invalidTransferTarget(
			"That member's account is scheduled for deletion"
		);
	}
	return { member, target };
}

/** Session only: API keys never start or accept an ownership transfer. */
function assertSession(c: {
	var: { principal?: { keyId: string | null } | undefined };
}): void {
	if (c.var.principal?.keyId) {
		throw sessionRequired();
	}
}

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
					inviteEmail({
						inviterName: user.name || user.email,
						serverName: server.name,
						to: email,
						url: inviteUrl,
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

	// ---- ownership transfer (registered before `/:id/members/:memberId`) ----

	app.get(`/:id/members/${TRANSFER_SEGMENT}`, async (c) => {
		const { user } = c.var;
		const { access, server } = await serverFor(c, null);
		const transfer = pendingTransfer(server);
		const isOwner = access.role === "owner";
		if (!(isOwner || transfer?.toUserId === user.id)) {
			return c.json({ transfer: null });
		}
		const decision = transferBillingDecision(deps.billing.mode, server);
		const blocked = decision.allowed ? null : decision.message;
		if (!transfer) {
			return c.json({ ...(isOwner ? { blocked } : {}), transfer: null });
		}
		const users = await findUsers([server.userId, transfer.toUserId]);
		return c.json({
			...(isOwner ? { blocked } : {}),
			transfer: toTransferDto(
				transfer,
				{ id: server.userId, user: users.get(server.userId) ?? null },
				users.get(transfer.toUserId) ?? null
			),
		});
	});

	app.post(`/:id/members/${TRANSFER_SEGMENT}`, async (c) => {
		const { user } = c.var;
		assertSession(c);
		const { server, serverId } = await serverFor(c, "owner");
		const input = await readJson(c, StartTransferInputSchema);
		if (!nameConfirmed(server.name, input.confirmName)) {
			throw badRequest("Type the server's name to confirm");
		}
		if (!transferableStatus(server)) {
			throw conflict("This server is being deleted", "invalid_state");
		}
		const decision = transferBillingDecision(deps.billing.mode, server);
		if (!decision.allowed) {
			throw transferBlocked(decision.message);
		}
		const { member, target } = await findTransferTarget(
			serverId,
			server.userId,
			input.memberId
		);
		const wait = deps.limits.invites.take(user.id);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
		const now = new Date();
		const transfer = newTransfer(member.userId, now);
		const updated = await GameServer.findOneAndUpdate(
			{
				_id: server._id,
				status: { $nin: ["deleted", "deleting"] },
				userId: user.id,
			},
			{ $set: { ownershipTransfer: transfer } },
			{ returnDocument: "after" }
		).exec();
		if (!updated) {
			throw transferUnavailable("This server can no longer be handed over");
		}
		const emailed = deps.email
			? await deps.email.send(
					transferEmail({
						ownerName: user.name || user.email,
						serverName: server.name,
						to: target.email,
						url: `${config.publicWebUrl}/servers/${serverId}/settings`,
					})
				)
			: false;
		await logActivity({
			message: `Offered ownership of the server to ${target.email}`,
			metadata: {
				emailed,
				expiresAt: transfer.expiresAt.toISOString(),
				toUserId: member.userId,
			},
			serverId,
			type: "ownership.transfer_started",
			userId: user.id,
		});
		return c.json(
			{
				blocked: null,
				transfer: toTransferDto(
					transfer,
					{ id: user.id, user: await findUser(user.id) },
					target
				),
			},
			201
		);
	});

	app.delete(`/:id/members/${TRANSFER_SEGMENT}`, async (c) => {
		const { user } = c.var;
		const { access, server, serverId } = await serverFor(c, null);
		// Also an expired one: canceling it only tidies up.
		const stored = server.ownershipTransfer ?? null;
		const isOwner = access.role === "owner";
		const isTarget = stored?.toUserId === user.id;
		if (!(isOwner || isTarget)) {
			// The same answer whether or not it is offered to someone else.
			throw noTransferForCaller();
		}
		if (!stored) {
			throw transferUnavailable("There is no pending handover");
		}
		if (!isOwner) {
			assertAccountScope(c.var.principal?.scope, "decline a handover");
		}
		await GameServer.updateOne(
			{ _id: server._id, "ownershipTransfer.toUserId": stored.toUserId },
			{ $set: { ownershipTransfer: null } }
		).exec();
		const users = await findUsers([stored.toUserId]);
		const targetEmail = users.get(stored.toUserId)?.email ?? "a member";
		await logActivity({
			message: isOwner
				? `Canceled the offer to hand the server to ${targetEmail}`
				: `${targetEmail} declined ownership of the server`,
			metadata: { toUserId: stored.toUserId },
			serverId,
			type: isOwner
				? "ownership.transfer_canceled"
				: "ownership.transfer_declined",
			userId: user.id,
		});
		return c.json({ ok: true });
	});

	app.post(`/:id/members/${TRANSFER_SEGMENT}/accept`, async (c) => {
		const { user } = c.var;
		assertSession(c);
		const { server, serverId } = await serverFor(c, null);
		const stored = server.ownershipTransfer ?? null;
		if (stored?.toUserId !== user.id) {
			// The same answer whether or not it is offered to someone else.
			throw noTransferForCaller();
		}
		if (!pendingTransfer(server)) {
			throw transferUnavailable("This handover has expired");
		}
		// As for invites: the address must be proven before a server changes hands.
		if (!user.emailVerified) {
			throw forbidden("Verify your email address to accept this server");
		}
		if (!transferableStatus(server)) {
			throw transferUnavailable("This server is being deleted");
		}
		// Its servers are deleted with the account: none changes hands now.
		if (await deletionPending(server.userId)) {
			throw transferUnavailable(
				"The owner's account is being deleted, so this server cannot be handed over"
			);
		}
		const decision = transferBillingDecision(deps.billing.mode, server);
		if (!decision.allowed) {
			throw transferBlocked(decision.message);
		}
		// The same conditions as for creating a server.
		await assertConsent(user.id);
		await assertBelowServerLimit(user.id, config.maxServersPerUser);
		const previousOwnerId = server.userId;
		await applyOwnershipTransfer(deps, server, user.id);
		await logActivity({
			message: `${user.email} accepted ownership of the server`,
			metadata: { fromUserId: previousOwnerId, toUserId: user.id },
			serverId,
			type: "ownership.transferred",
			userId: user.id,
		});
		return c.json({ serverId });
	});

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
