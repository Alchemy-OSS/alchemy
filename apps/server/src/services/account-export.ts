import { toNotificationChannelDto } from "@alchemy/db/dto";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { NotificationChannel } from "@alchemy/db/models/notification-channel.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { ACCOUNT_EXPORT_ACTIVITY_MAX } from "@alchemy/shared/account-export";
import {
	ACCOUNT_EXPORT_FORMAT_VERSION,
	type AccountExportDto,
	AccountExportDtoSchema,
} from "@alchemy/shared/api";
import { normalizePermissions } from "@alchemy/shared/permissions";
import mongoose from "mongoose";

import { serverVisibleToClient } from "../lib/game-rules";
import type { AppDeps, SessionUser } from "../types";
import {
	exportAddons,
	exportCredits,
	exportSftp,
	exportUnpaidInvoices,
	iso,
	linkedCustomerId,
} from "./account-export-billing";
import { accountTimeZone } from "./account-preferences";
import { userConsent } from "./account-state";

interface UserRow {
	_id: mongoose.Types.ObjectId;
	createdAt?: Date;
}

/**
 * `GET /api/account/export` (v5 H7): everything stored about the caller,
 * parsed against `AccountExportDtoSchema` before it is sent. Secrets never
 * appear (variables are masked as in `GameServerDto`; API keys and channel
 * targets only as previews; the SFTP password not at all).
 */
export async function buildAccountExport(
	deps: Pick<AppDeps, "apiKeys" | "notifier" | "store" | "trial">,
	user: Pick<SessionUser, "email" | "emailVerified" | "id" | "name">,
	now = new Date()
): Promise<AccountExportDto> {
	const row = isObjectIdString(user.id)
		? await mongoose.connection
				.collection<UserRow>("user")
				.findOne({ _id: toObjectId(user.id) }, { projection: { createdAt: 1 } })
		: null;
	const consent = await userConsent(user.id);
	const timeZone = await accountTimeZone(user.id);
	const servers = await GameServer.find({ userId: user.id })
		.sort({ createdAt: -1 })
		.exec();
	const ownedIds = servers.map((server) => server._id);
	const memberships = await ServerMember.find({ userId: user.id })
		.lean()
		.exec();
	const sharedServers = await GameServer.find({
		_id: { $in: memberships.map((member) => member.serverId) },
	})
		.select({ _id: 1, name: 1 })
		.lean()
		.exec();
	const sharedNames = new Map(
		sharedServers.map((server) => [server._id.toString(), server.name])
	);
	// One more than the export holds tells whether older ones are left out.
	const activity = await ActivityLog.find({
		$or: [{ serverId: { $in: ownedIds } }, { userId: user.id }],
	})
		.sort({ createdAt: -1 })
		.limit(ACCOUNT_EXPORT_ACTIVITY_MAX + 1)
		.lean()
		.exec();
	const channels = await NotificationChannel.find({
		$or: [{ createdBy: user.id }, { ownerId: user.id }],
	})
		.lean()
		.exec();
	const subscriptions = servers.flatMap((server) => {
		const { billing, planAddons, planStorage } = server;
		const entries: AccountExportDto["billing"]["subscriptions"] = [];
		for (const [id, periodEnd] of [
			[billing?.subscriptionId, billing?.currentPeriodEnd],
			[billing?.staticIpSubscriptionId, billing?.currentPeriodEnd],
			[planAddons?.memorySubscriptionId, planAddons?.memoryPeriodEnd],
			[planAddons?.serversSubscriptionId, planAddons?.serversPeriodEnd],
			[planStorage?.subscriptionId, planStorage?.periodEnd],
			// Removed add-ons whose last invoice is still to come.
			...(planAddons?.closingSubscriptionIds ?? []).map(
				(closingId) => [closingId, null] as const
			),
		] as const) {
			if (id) {
				entries.push({
					currentPeriodEnd: iso(periodEnd),
					id,
					serverId: server._id.toString(),
					status: server.status,
				});
			}
		}
		return entries;
	});
	// A partner server's payer is an outside customer, not this account (#105).
	const ownServers = servers.filter((server) => !server.partner);
	const customerId =
		ownServers.find((server) => server.billing?.polarCustomerId)?.billing
			?.polarCustomerId ?? (await linkedCustomerId(user.id));
	const body: AccountExportDto = {
		account: {
			createdAt: iso(row?.createdAt) ?? new Date(0).toISOString(),
			email: user.email,
			emailVerified: Boolean(user.emailVerified),
			id: user.id,
			name: user.name,
			termsAcceptedAt: consent.termsAcceptedAt,
			termsVersion: consent.termsVersion,
			timeZone,
		},
		activity: activity.slice(0, ACCOUNT_EXPORT_ACTIVITY_MAX).map((entry) => ({
			actorType: entry.actorType ?? (entry.userId ? "user" : "system"),
			createdAt: new Date(entry.createdAt).toISOString(),
			id: entry._id.toString(),
			keyId: entry.keyId ?? null,
			message: entry.message,
			metadata: entry.metadata ?? {},
			// v6 L8: account events have no server ("" in this layout).
			serverId: entry.serverId?.toString() ?? "",
			type: entry.type,
			userId: entry.userId ?? null,
			// v6 L8: the caller's own entries and entries on servers they own.
			...(entry.ip ? { ip: entry.ip } : {}),
			...(entry.userAgent ? { userAgent: entry.userAgent } : {}),
		})),
		activityTruncated: activity.length > ACCOUNT_EXPORT_ACTIVITY_MAX,
		// A failed read fails the export: an empty list would say "no keys".
		apiKeys: await deps.apiKeys.list(user.id),
		billing: {
			addons: await exportAddons(user.id),
			credits: await exportCredits(user.id),
			customerId,
			subscriptions,
			unpaidInvoices: await exportUnpaidInvoices(user.id),
		},
		exportedAt: now.toISOString(),
		formatVersion: ACCOUNT_EXPORT_FORMAT_VERSION,
		memberships: memberships.map((member) => ({
			permissions: normalizePermissions(member.permissions ?? []),
			role: "member" as const,
			serverId: member.serverId.toString(),
			serverName: sharedNames.get(member.serverId.toString()) ?? "",
		})),
		notificationChannels: channels.map((channel) =>
			toNotificationChannelDto(
				channel,
				deps.notifier?.targetPreview(channel) ?? channel.kind
			)
		),
		// More games: a client from before the batch cannot parse the newer
		// game ids, so those servers are left out of its export.
		servers: servers
			.filter((server) => serverVisibleToClient(server))
			.map((server) => deps.store.fullDto(server)),
		sftp: await exportSftp(user.id),
		trial: await deps.trial.status(user),
	};
	return AccountExportDtoSchema.parse(body);
}
