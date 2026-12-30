import { randomUUID } from "node:crypto";

import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	acquirePlatformLock,
	PlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import {
	ACTIVITY_IP_RETENTION_DAYS,
	type AccountAuditEntryDto,
	type AccountAuditQuery,
	type AccountAuditResponse,
	AUDIT_CSV_MAX_ROWS,
} from "@alchemy/shared/account-security";
import type { ActorType } from "@alchemy/shared/api-keys";
import {
	formatAuditCursor,
	parseAuditCursor,
} from "@alchemy/shared/audit-cursor";
import { activityMessageText } from "@alchemy/shared/words";
import type { QueryFilter, Types } from "mongoose";

import { notFound } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { SFTP_LOGIN_TYPE, sftpLoginMessage } from "./activity";
import { findUsers } from "./users";

const log = createLogger("account-audit");

const DAY_MS = 24 * 60 * 60_000;
/** `platform_locks` name of the daily IP / user-agent retention sweep. */
export const ACTIVITY_IP_SWEEP_LOCK = "activity_ip_retention";

interface ActivityRow {
	_id: Types.ObjectId;
	actorType?: ActorType | null;
	createdAt: Date;
	ip?: string | null;
	keyId?: string | null;
	message: string;
	metadata?: Record<string, unknown>;
	serverId: Types.ObjectId | null;
	type: string;
	userAgent?: string | null;
	userId: string | null;
}

/**
 * The audit scope of `userId` (v6 L8): their own actions anywhere (which
 * includes their account events) and every entry on servers they own,
 * deleted servers included. With `serverId`, only that server: all of its
 * entries when owned, only the caller's own when they are (or were) a
 * member; any other id is 404 (no existence oracle).
 */
async function auditFilter(
	userId: string,
	serverId: string | undefined
): Promise<QueryFilter<ActivityRow>> {
	if (serverId === undefined) {
		const owned = await GameServer.find({ userId })
			.select({ _id: 1 })
			.lean()
			.exec();
		return {
			$or: [{ userId }, { serverId: { $in: owned.map((s) => s._id) } }],
		};
	}
	if (!isObjectIdString(serverId)) {
		throw notFound("Server not found");
	}
	const id = toObjectId(serverId);
	const server = await GameServer.findById(id)
		.select({ userId: 1 })
		.lean()
		.exec();
	if (server?.userId === userId) {
		return { serverId: id };
	}
	const [member, acted] = await Promise.all([
		ServerMember.exists({ serverId: id, userId }).exec(),
		ActivityLog.exists({ serverId: id, userId }).exec(),
	]);
	if (!(server && (member || acted))) {
		throw notFound("Server not found");
	}
	return { serverId: id, userId };
}

async function serverNames(
	rows: readonly ActivityRow[]
): Promise<Map<string, string>> {
	const ids = [
		...new Set(
			rows.flatMap((row) => (row.serverId ? [row.serverId.toString()] : []))
		),
	];
	if (ids.length === 0) {
		return new Map();
	}
	const servers = await GameServer.find({
		_id: { $in: ids.map(toObjectId) },
		deletedAt: null,
	})
		.select({ name: 1 })
		.lean()
		.exec();
	return new Map(servers.map((server) => [server._id.toString(), server.name]));
}

async function toEntries(
	rows: readonly ActivityRow[]
): Promise<AccountAuditEntryDto[]> {
	const [actors, names] = await Promise.all([
		findUsers(rows.map((row) => row.userId)),
		serverNames(rows),
	]);
	return rows.map((row) => {
		const actor = row.userId ? actors.get(row.userId) : undefined;
		const serverId = row.serverId?.toString() ?? null;
		return {
			actor: actor
				? { email: actor.email || null, id: actor.id, name: actor.name }
				: null,
			actorType: row.actorType ?? (row.userId ? "user" : "system"),
			createdAt: new Date(row.createdAt).toISOString(),
			id: row._id.toString(),
			ip: row.ip ?? null,
			keyId: row.keyId ?? null,
			message: activityMessageText(row.message),
			metadata: row.metadata ?? {},
			serverId,
			serverName: serverId ? (names.get(serverId) ?? null) : null,
			type: row.type,
			userAgent: row.userAgent ?? null,
		};
	});
}

/** The entries after a page's last one, in the order of {@link newestRows}. */
function olderThan(before: string | undefined): QueryFilter<ActivityRow> {
	const cursor = before === undefined ? null : parseAuditCursor(before);
	if (!cursor) {
		return {};
	}
	const { at, id } = cursor;
	if (id === null) {
		return { createdAt: { $lt: at } };
	}
	return {
		$or: [
			{ createdAt: { $lt: at } },
			{ _id: { $lt: toObjectId(id) }, createdAt: at },
		],
	};
}

/**
 * The rows in scope, newest first; the id settles equal times (#273). The
 * sort is a list because the order of its keys counts.
 */
async function newestRows(
	userId: string,
	query: Pick<AccountAuditQuery, "before" | "serverId">,
	limit: number
): Promise<ActivityRow[]> {
	const filter = await auditFilter(userId, query.serverId);
	return await ActivityLog.find({ $and: [filter, olderThan(query.before)] })
		.sort([
			["createdAt", -1],
			["_id", -1],
		])
		.limit(limit)
		.lean<ActivityRow[]>()
		.exec();
}

/**
 * `GET /api/account/audit` (v6 L8, JSON): newest first, paged by
 * `before` (the `nextCursor` of the previous page). Every entry in scope
 * carries its IP and user agent: they are the caller's own actions or
 * actions on servers the caller owns.
 */
export async function listAccountAudit(
	userId: string,
	query: Pick<AccountAuditQuery, "before" | "limit" | "serverId">
): Promise<AccountAuditResponse> {
	const rows = await newestRows(userId, query, query.limit + 1);
	const page = rows.slice(0, query.limit);
	const last = page.at(-1);
	return {
		entries: await toEntries(page),
		nextCursor:
			rows.length > query.limit && last
				? formatAuditCursor({
						createdAt: last.createdAt,
						id: last._id.toString(),
					})
				: null,
	};
}

/**
 * The CSV export's entries: the same scope, newest first, at most
 * `AUDIT_CSV_MAX_ROWS` (older entries need a `before` cursor).
 */
export async function accountAuditForCsv(
	userId: string,
	query: Pick<AccountAuditQuery, "before" | "serverId">
): Promise<AccountAuditEntryDto[]> {
	return await toEntries(await newestRows(userId, query, AUDIT_CSV_MAX_ROWS));
}

/** `alchemy-audit-<YYYY-MM-DD>.csv` (UTC date of the export). */
export function auditCsvFilename(now = new Date()): string {
	return `alchemy-audit-${now.toISOString().slice(0, 10)}.csv`;
}

/**
 * v6 L8: unset `ip` and `userAgent` on activity entries older than
 * `ACTIVITY_IP_RETENTION_DAYS` (the entries themselves follow the normal
 * activity retention). Returns the number of entries cleared.
 */
export async function clearExpiredActivityOrigins(
	now = new Date()
): Promise<number> {
	const cutoff = new Date(now.getTime() - ACTIVITY_IP_RETENTION_DAYS * DAY_MS);
	const result = await ActivityLog.updateMany(
		{
			$or: [{ ip: { $exists: true } }, { userAgent: { $exists: true } }],
			createdAt: { $lt: cutoff },
		},
		{ $unset: { ip: "", userAgent: "" } }
	).exec();
	// #71: older SFTP login entries kept the address in their text and in
	// `metadata.remoteIp`; they lose both at the same age.
	const legacy = await ActivityLog.updateMany(
		{
			createdAt: { $lt: cutoff },
			"metadata.remoteIp": { $exists: true },
			type: SFTP_LOGIN_TYPE,
		},
		[
			{
				$set: {
					message: {
						$cond: [
							{ $eq: ["$metadata.write", true] },
							sftpLoginMessage(true),
							{
								$cond: [
									{ $eq: ["$metadata.write", false] },
									sftpLoginMessage(false),
									sftpLoginMessage(undefined),
								],
							},
						],
					},
				},
			},
			{ $unset: "metadata.remoteIp" },
		],
		{ updatePipeline: true }
	).exec();
	return result.modifiedCount + legacy.modifiedCount;
}

/**
 * Run {@link clearExpiredActivityOrigins} at most once a day across every
 * API instance: the `platform_locks` lease is taken by a one-off holder
 * for a day and never released, so it only succeeds after it expired.
 * Returns null when another instance (or an earlier run) holds the day.
 */
export async function sweepActivityOriginsDaily(
	now = new Date()
): Promise<number | null> {
	// While the day's lease is held, taking it would only collide with it,
	// which the database logs as a duplicate-key error on every tick (#66).
	const held = await PlatformLock.exists({
		_id: ACTIVITY_IP_SWEEP_LOCK,
		lockedUntil: { $gt: now },
	}).exec();
	if (held) {
		return null;
	}
	const acquired = await acquirePlatformLock(
		ACTIVITY_IP_SWEEP_LOCK,
		`sweep:${randomUUID()}`,
		DAY_MS,
		now
	);
	if (!acquired) {
		return null;
	}
	const cleared = await clearExpiredActivityOrigins(now);
	if (cleared > 0) {
		log.info("cleared IP addresses and user agents of old activity", {
			cleared,
			retentionDays: ACTIVITY_IP_RETENTION_DAYS,
		});
	}
	return cleared;
}
