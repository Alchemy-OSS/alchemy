import { inviteStatus } from "@alchemy/db/dto";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	ServerInvite,
	type ServerInviteFields,
} from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { accessFor, normalizePermissions } from "@alchemy/shared/permissions";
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
import { ApiHttpError, forbidden } from "../lib/errors";
import { hashToken } from "../lib/tokens";
import { logActivity } from "../services/activity";
import { requireUser } from "../services/session";
import { findUser } from "../services/users";
import type { AppDeps, AppEnv, SessionUser } from "../types";

const TOKEN = /^[A-Za-z0-9_-]{20,128}$/;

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

/** Throw unless `user` may accept the pending `invite` (status, server, email). */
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
					permissions: normalizePermissions(invite.permissions),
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
					if (invite.acceptedBy === user.id) {
						return c.json({ serverId });
					}
					return yield* goneFailure("This invite was already accepted");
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
