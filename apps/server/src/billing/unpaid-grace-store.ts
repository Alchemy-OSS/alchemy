import { toObjectId } from "@alchemy/db/ids";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import {
	GameServer,
	type GameServerFields,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";
import { getPlan, serverLimits } from "@alchemy/shared/plans";
import type { Backup } from "@alchemy/shared/protocol";
import { MAX_BACKUP_KEEP_LAST } from "@alchemy/shared/schedules";
import type { Types } from "mongoose";

import { logActivity } from "../services/activity";
import { listedBackups } from "../services/listed-backups";
import { sendOpsEvent } from "../services/platform-watchdog";
import { requestServerDeletion } from "../services/server-delete";
import { findUser } from "../services/users";
import type { AppDeps } from "../types";
import {
	UNPAID_FINAL_BACKUP_REASON,
	type UnpaidGraceDeps,
	type UnpaidGraceStore,
	type UnpaidServer,
} from "./unpaid-grace";
import { holdRefusedServer, releaseHeldServers } from "./unpaid-hold";
import { settleKeptServers } from "./unpaid-kept";
import { recoverPaidServer } from "./unpaid-recheck";

type ServerLean = Pick<
	GameServerFields,
	"billing" | "name" | "planId" | "trial" | "userId"
> & { _id: Types.ObjectId };

const SELECT = {
	_id: 1,
	"billing.unpaidFinalBackup": 1,
	"billing.unpaidSince": 1,
	"billing.unpaidWarnings": 1,
	name: 1,
	planId: 1,
	trial: 1,
	userId: 1,
};

function toUnpaid(server: ServerLean): UnpaidServer {
	return {
		billing: {
			unpaidFinalBackup: server.billing?.unpaidFinalBackup ?? null,
			unpaidSince: server.billing?.unpaidSince ?? null,
			unpaidWarnings: server.billing?.unpaidWarnings ?? [],
		},
		id: server._id.toString(),
		name: server.name,
		planId: server.planId,
		trial: server.trial,
		userId: server.userId,
	};
}

/** Filter of a server whose clock runs (never an adopted or a kept one). */
function unpaidFilter(serverId?: string): Record<string, unknown> {
	return {
		...(serverId ? { _id: toObjectId(serverId) } : {}),
		adopted: null,
		"billing.unpaidKept": { $ne: true },
		"billing.unpaidSince": { $type: "date" },
		status: { $nin: GONE_SERVER_STATUSES },
		suspendedAt: { $ne: null },
	};
}

/** The grace sweep's storage on MongoDB. */
export const mongoUnpaidGraceStore: UnpaidGraceStore = {
	async claimBackupFailure(serverId, now) {
		const result = await GameServer.updateOne(
			{
				...unpaidFilter(serverId),
				"billing.unpaidFinalBackup": { $type: "object" },
				"billing.unpaidFinalBackup.failureToldAt": null,
			},
			{ $set: { "billing.unpaidFinalBackup.failureToldAt": now } }
		).exec();
		return result.modifiedCount === 1;
	},
	async claimFinalBackup(serverId, now) {
		const result = await GameServer.updateOne(
			{ ...unpaidFilter(serverId), "billing.unpaidFinalBackup": null },
			{
				$set: {
					"billing.unpaidFinalBackup": { backupId: null, startedAt: now },
				},
			}
		).exec();
		return result.modifiedCount === 1;
	},
	async claimWarning(serverId, day) {
		const result = await GameServer.updateOne(
			{ ...unpaidFilter(serverId), "billing.unpaidWarnings": { $ne: day } },
			{ $addToSet: { "billing.unpaidWarnings": day } }
		).exec();
		return result.modifiedCount === 1;
	},
	async finalBackupUploaded(serverId, backupId) {
		const record = await BackupRecord.exists({
			backupId,
			s3Key: { $ne: null },
			serverId: toObjectId(serverId),
			uploadedAt: { $ne: null },
		}).exec();
		return record !== null;
	},
	async keepFinalBackup(serverId, backupId) {
		await BackupRecord.updateOne(
			{ backupId, serverId: toObjectId(serverId) },
			{ $set: { keepAfterServerDeleted: true } }
		).exec();
	},
	async listUnpaid(now) {
		// Servers suspended before the grace period existed start their clock now.
		await GameServer.updateMany(
			{
				adopted: null,
				"billing.unpaidKept": { $ne: true },
				"billing.unpaidSince": null,
				status: { $nin: GONE_SERVER_STATUSES },
				suspendedAt: { $ne: null },
			},
			{ $set: { "billing.unpaidSince": now, "billing.unpaidWarnings": [] } }
		).exec();
		const servers = await GameServer.find(unpaidFilter())
			.select(SELECT)
			.lean<ServerLean[]>()
			.exec();
		return servers.map(toUnpaid);
	},
	async ownerEmail(userId) {
		return (await findUser(userId))?.email ?? null;
	},
	async recordFinalBackupId(serverId, backupId) {
		await GameServer.updateOne(
			{ ...unpaidFilter(serverId), "billing.unpaidFinalBackup.backupId": null },
			{ $set: { "billing.unpaidFinalBackup.backupId": backupId } }
		).exec();
	},
	async stillUnpaid(serverId) {
		const server = await GameServer.findOne(unpaidFilter(serverId))
			.select(SELECT)
			.lean<ServerLean>()
			.exec();
		return server ? toUnpaid(server) : null;
	},
};

/**
 * The newest ready backup of an agent that refuses to make another one
 * (MAX_BACKUPS in apps/agent/src/backups.ts, which does not count failed
 * ones); null while it has room.
 */
export function newestWhenFull(backups: Backup[]): Backup | null {
	const held = backups.filter((backup) => backup.status !== "failed");
	if (held.length < MAX_BACKUP_KEEP_LAST) {
		return null;
	}
	const [newest] = held
		.filter((backup) => backup.status === "ready")
		.sort((a, b) => b.createdAt - a.createdAt);
	return newest ?? null;
}

/** Production wiring of the grace sweep (maintenance chore). */
export function unpaidGraceDeps(
	deps: Pick<
		AppDeps,
		| "billing"
		| "bus"
		| "capacity"
		| "config"
		| "email"
		| "hub"
		| "offsite"
		| "queue"
		| "store"
	>
): UnpaidGraceDeps {
	return {
		activity: logActivity,
		createBackup: (serverId, name) =>
			deps.hub.call(serverId, "backup.create", { name }),
		deleteServer: async (serverId, message) => {
			const server = await deps.store.findById(serverId);
			if (server) {
				await requestServerDeletion(deps, server, null, message);
			}
		},
		email: deps.email,
		isConnected: (serverId) => deps.hub.isConnected(serverId),
		newestBackupWhenFull: async (serverId) =>
			newestWhenFull((await listedBackups(deps, serverId)) ?? []),
		offsiteRetentionDays: (server) => {
			const plan = getPlan(server.planId);
			if (!(deps.offsite.enabled && plan)) {
				return 0;
			}
			const limits = serverLimits(plan, Boolean(server.trial?.active));
			return limits.backupSlots > 0 ? limits.backupRetentionDays : 0;
		},
		paidAfterAll: async (serverId) => {
			const server = await deps.store.findById(serverId);
			return server ? await recoverPaidServer(deps.billing, server) : false;
		},
		paymentRefused: (serverId, now) =>
			holdRefusedServer(
				{
					alert: (event) =>
						sendOpsEvent(
							{
								config: deps.config,
								emailOperators: (subject, text) =>
									deps.capacity.emailOperators(subject, text),
							},
							event
						),
					billing: deps.billing,
				},
				serverId,
				now
			),
		recordBackup: async (serverId, backup) => {
			await deps.offsite.recordCreated(serverId, backup, null, true);
		},
		store: {
			...mongoUnpaidGraceStore,
			listUnpaid: async (now) => {
				await settleKeptServers(deps);
				await releaseHeldServers(deps.billing, now);
				return mongoUnpaidGraceStore.listUnpaid(now);
			},
		},
		wake: async (serverId) => {
			await deps.queue.enqueue(serverId, "wake", {
				context: { reason: UNPAID_FINAL_BACKUP_REASON },
			});
		},
		webUrl: deps.config.publicWebUrl,
	};
}
