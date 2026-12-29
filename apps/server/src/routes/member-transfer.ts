import type { UserSummary } from "@alchemy/db/dto";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import {
	StartTransferInputSchema,
	TRANSFER_SEGMENT,
} from "@alchemy/shared/ownership-transfer";
import { Hono } from "hono";

import {
	acceptPaidTransfer,
	transferPaymentQuote,
} from "../billing/transfer-checkout";
import { transferEmail } from "../lib/email";
import {
	badRequest,
	conflict,
	forbidden,
	notFound,
	tooManyRequests,
} from "../lib/errors";
import { readJson } from "../lib/validate";
import { assertAccountScope, serverFor } from "../services/access";
import { assertConsent, deletionPending } from "../services/account-state";
import { logActivity } from "../services/activity";
import type { MemberLean } from "../services/member-invites";
import {
	applyOwnershipTransfer,
	invalidTransferTarget,
	nameConfirmed,
	newTransfer,
	noTransferForCaller,
	pendingTransfer,
	toTransferDto,
	transferableStatus,
	transferBillingDecision,
	transferBlocked,
	transferOutcome,
	transferUnavailable,
} from "../services/ownership-transfer";
import { assertBelowServerLimit } from "../services/server-limit";
import { sessionRequired } from "../services/session";
import { lastTransferOutcome } from "../services/transfer-outcome";
import { findUser, findUsers } from "../services/users";
import type { AppDeps, AppEnv } from "../types";

const AWAITING_PAYMENT =
	"This handover is waiting for the new owner's payment. Cancel it before offering the server again";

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
 * `GET/POST/DELETE /api/servers/:id/members/transfer` and
 * `POST .../transfer/accept`: the owner offers the server to an accepted
 * member, who accepts or declines; the owner can cancel. Mounted by
 * `createMemberRoutes` (behind `requireUser`) before
 * `/:id/members/:memberId`, which would otherwise take `transfer` for a
 * membership id.
 */
export function createMemberTransferRoutes(deps: AppDeps) {
	const { config } = deps;
	const app = new Hono<AppEnv>();

	app.get(`/:id/members/${TRANSFER_SEGMENT}`, async (c) => {
		const { user } = c.var;
		const { access, server } = await serverFor(c, null);
		const transfer = pendingTransfer(server);
		const isOwner = access.role === "owner";
		if (!(isOwner || transfer?.toUserId === user.id)) {
			// The old owner and the target of a finished transfer see its end.
			const outcome = await lastTransferOutcome(server, user.id);
			return c.json({ transfer: null, ...(outcome ? { outcome } : {}) });
		}
		// The owner and the member it is offered to both see why billing
		// blocks it, so the panel explains it instead of offering a button
		// that can only fail (accepting returns the same message).
		const decision = transferBillingDecision(deps.billing.mode, server);
		const blocked = decision.allowed ? null : decision.message;
		if (!transfer) {
			const outcome = await lastTransferOutcome(server, user.id);
			return c.json({
				blocked,
				transfer: null,
				...(outcome ? { outcome } : {}),
			});
		}
		const users = await findUsers([server.userId, transfer.toUserId]);
		return c.json({
			blocked,
			transfer: toTransferDto(
				transfer,
				{ id: server.userId, user: users.get(server.userId) ?? null },
				users.get(transfer.toUserId) ?? null,
				transferPaymentQuote(deps.billing.mode, server, transfer)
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
		if (server.ownershipTransferSettlement) {
			throw transferUnavailable(
				"The previous handover of this server is still being finished. Try again in a few minutes"
			);
		}
		// Security LOW 1: a new offer would orphan the target's open checkout.
		if (pendingTransfer(server)?.status === "awaiting_payment") {
			throw transferUnavailable(AWAITING_PAYMENT);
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
				// The checks above, again in the write (a payment, an accept or
				// a settlement may have come in between).
				$or: [
					{ "ownershipTransfer.status": { $ne: "awaiting_payment" } },
					{ "ownershipTransfer.expiresAt": { $lte: now } },
				],
				ownershipTransferSettlement: null,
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
					await transferEmail({
						ownerName: user.name || user.email,
						serverName: server.name,
						to: target.email,
						url: `${config.publicWebUrl}/servers/${serverId}/settings`,
						webUrl: config.publicWebUrl,
					})
				)
			: false;
		await logActivity({
			// Security LOW 5: no address in the text every member reads.
			message: "Offered ownership of the server to a member",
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
					target,
					transferPaymentQuote(deps.billing.mode, updated, transfer)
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
		const cleared = await GameServer.updateOne(
			{ _id: server._id, "ownershipTransfer.toUserId": stored.toUserId },
			{
				$set: {
					ownershipTransfer: null,
					ownershipTransferOutcome: transferOutcome(
						isOwner ? "canceled" : "declined",
						{ fromUserId: server.userId, toUserId: stored.toUserId }
					),
				},
			}
		).exec();
		if (cleared.matchedCount === 0) {
			// The payment moved it in between.
			throw transferUnavailable("This handover has already been completed");
		}
		await logActivity({
			// The actor is shown with the entry; no address in the text.
			message: isOwner
				? "Canceled the offer to hand the server over"
				: "Declined ownership of the server",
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
		await assertBelowServerLimit(user.id, config);
		const previousOwnerId = server.userId;
		if (decision.payment !== "none") {
			// A paid server moves once the target pays with their own billing.
			const paid = await acceptPaidTransfer(deps, server, user);
			if (paid.status === "awaiting_payment") {
				await logActivity({
					message: "Opened a checkout to take over the server",
					metadata: { fromUserId: previousOwnerId, toUserId: user.id },
					serverId,
					type: "ownership.transfer_payment_started",
					userId: user.id,
				});
			}
			return c.json(paid);
		}
		await applyOwnershipTransfer(deps, server, user.id);
		await logActivity({
			message: "Accepted ownership of the server",
			metadata: { fromUserId: previousOwnerId, toUserId: user.id },
			serverId,
			type: "ownership.transferred",
			userId: user.id,
		});
		return c.json({ serverId });
	});

	return app;
}
