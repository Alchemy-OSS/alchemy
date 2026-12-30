import { inviteStatus } from "@alchemy/db/dto";
import { GameServer } from "@alchemy/db/models/game-server.model";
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
	normalizePermissions,
	withoutMembersPermission,
} from "@alchemy/shared/permissions";
import { Effect } from "effect";
import { Hono } from "hono";

import { attempt, NotFound } from "../effect/errors";
import {
	CurrentUser,
	effectRoutes,
	HonoContext,
	routeParam,
} from "../effect/hono";
import { AgentTunnel } from "../effect/services";
import { currentClientCapabilities } from "../lib/client-capabilities";
import { ApiHttpError, forbidden } from "../lib/errors";
import { hashToken } from "../lib/tokens";
import { logActivity } from "../services/activity";
import { inviterMayStillInvite } from "../services/member-rules";
import { requireUser } from "../services/session";
import { findUser } from "../services/users";
import type { AppDeps, AppEnv, SessionUser } from "../types";

const TOKEN = /^[A-Za-z0-9_-]{20,128}$/;
/** A second accept this soon may come before the first one wrote the membership. */
const ACCEPT_GRACE_MS = 5000;

type InviteLean = ServerInviteFields & { _id: { toString: () => string } };

const invalid = (message = "This invite link is not valid") =>
	new ApiHttpError(404, "invite_invalid", message);
const gone = (message: string) =>
	new ApiHttpError(410, "invite_invalid", message);
/** `gone` as a typed failure (same 410 answer). */
const goneFailure = (message: string) =>
	new NotFound({ code: "invite_invalid", gone: true, message });

async function findInvite(token: string): Promise<InviteLean> {
	if (!TOKEN.test(token)) {
		throw invalid();
	}
	const invite = await ServerInvite.findOne({ tokenHash: hashToken(token) })
		.lean<InviteLean>()
		.exec();
	if (!invite) {
		throw invalid();
	}
	return invite;
}

/**
 * Whether the invite `userId` used still stands for their access: it does
 * not once they were removed or left, or when the server is gone.
 */
async function stillIn(invite: InviteLean, userId: string): Promise<boolean> {
	const acceptedAt = invite.acceptedAt?.getTime() ?? 0;
	if (Date.now() - acceptedAt < ACCEPT_GRACE_MS) {
		return true;
	}
	const { serverId } = invite;
	const [server, member] = await Promise.all([
		GameServer.findById(serverId)
			.select({ status: 1, userId: 1 })
			.lean()
			.exec(),
		ServerMember.findOne({ serverId, userId }).select({ _id: 1 }).lean().exec(),
	]);
	return (
		server !== null &&
		server.status !== "deleted" &&
		(member !== null || server.userId === userId)
	);
}

/** Throw unless `user` may accept the pending `invite` (status, server, email, sender). */
async function assertAcceptable(
	invite: InviteLean,
	user: SessionUser
): Promise<void> {
	const status = inviteStatus(invite);
	if (status === "revoked") {
		throw gone("This invite was revoked");
	}
	if (status === "expired") {
		throw gone("This invite has expired");
	}
	const server = await GameServer.findById(invite.serverId)
		.select({ status: 1, userId: 1 })
		.lean()
		.exec();
	if (!server || server.status === "deleted") {
		throw gone("This server no longer exists");
	}
	if (server.userId === user.id) {
		throw forbidden("You own this server");
	}
	if (user.email.trim().toLowerCase() !== invite.email) {
		throw forbidden("This invite was sent to a different email");
	}
	// Always: without proof of the address, anyone holding the link could
	// sign up as the invitee (whatever the global sign-in policy is).
	if (!user.emailVerified) {
		throw forbidden("Verify your email address to accept this invite");
	}
	// An invite from a member who was removed or lost those permissions is
	// revoked when that happens; this catches one that slipped through.
	const inviter =
		invite.invitedBy === server.userId
			? null
			: await ServerMember.findOne({
					serverId: invite.serverId,
					userId: invite.invitedBy,
				})
					.lean<ServerMemberFields>()
					.exec();
	if (!inviterMayStillInvite(server.userId, inviter, invite)) {
		throw gone("This invite is no longer valid");
	}
}

/**
 * `GET /api/invites/:token` + `POST /api/invites/:token/accept` (F5), as
 * Effects.
 */
export function createInviteRoutes(deps: AppDeps) {
	const app = new Hono<AppEnv>();
	const routes = effectRoutes(deps);
	app.use("*", requireUser(deps));

	app.get(
		"/:token",
		routes.user(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const token = yield* routeParam("token");
				const invite = yield* attempt(() => findInvite(token));
				const server = yield* attempt(() =>
					GameServer.findById(invite.serverId)
						.select({ gameId: 1, name: 1, status: 1 })
						.lean()
						.exec()
				);
				if (!server || server.status === "deleted") {
					return yield* goneFailure("This server no longer exists");
				}
				const inviter = yield* attempt(() => findUser(invite.invitedBy));
				const status = inviteStatus(invite);
				if (status === "revoked" || status === "expired") {
					return yield* new NotFound({
						code: "invite_invalid",
						details: { status },
						gone: true,
						message:
							status === "revoked"
								? "This invite was revoked"
								: "This invite has expired",
					});
				}
				return c.json({
					email: invite.email,
					expiresAt: new Date(invite.expiresAt).toISOString(),
					gameId: server.gameId,
					invitedBy: inviter?.name ?? "The owner",
					// Clients that cannot parse `members` do not get it (the accept
					// still grants what the invite holds).
					permissions: currentClientCapabilities().has("members-admin")
						? normalizePermissions(invite.permissions)
						: withoutMembersPermission(
								normalizePermissions(invite.permissions)
							),
					serverName: server.name,
					status,
				});
			})
		)
	);

	app.post(
		"/:token/accept",
		routes.user(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				const { bus } = yield* AgentTunnel;
				const token = yield* routeParam("token");
				const invite = yield* attempt(() => findInvite(token));
				const serverId = invite.serverId.toString();
				if (invite.status === "accepted") {
					if (invite.acceptedBy !== user.id) {
						return yield* goneFailure("This invite was already accepted");
					}
					if (yield* attempt(() => stillIn(invite, user.id))) {
						return c.json({ serverId });
					}
					return yield* goneFailure(
						"This invite was already used. Ask for a new one"
					);
				}
				yield* attempt(() => assertAcceptable(invite, user));
				const now = new Date();
				// Claim the invite atomically: only one request can flip it to accepted.
				const claimed = yield* attempt(() =>
					ServerInvite.findOneAndUpdate(
						{ _id: invite._id, expiresAt: { $gt: now }, status: "pending" },
						{
							$set: {
								acceptedAt: now,
								acceptedBy: user.id,
								status: "accepted",
							},
						},
						{ returnDocument: "after" }
					).exec()
				);
				if (!claimed) {
					return yield* goneFailure("This invite is no longer valid");
				}
				const permissions = normalizePermissions(invite.permissions);
				yield* attempt(() =>
					ServerMember.updateOne(
						{ serverId: invite.serverId, userId: user.id },
						{
							$set: { permissions },
							$setOnInsert: { invitedBy: invite.invitedBy },
						},
						{ upsert: true }
					).exec()
				);
				bus.publishAccess(serverId, user.id, accessFor("member", permissions));
				yield* attempt(() =>
					logActivity({
						message: `${user.email} accepted the invite`,
						metadata: { inviteId: invite._id.toString(), permissions },
						serverId,
						type: "members.accepted",
						userId: user.id,
					})
				);
				return c.json({ serverId });
			})
		)
	);

	return app;
}
