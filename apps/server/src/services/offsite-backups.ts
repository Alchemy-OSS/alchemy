import { toObjectId } from "@alchemy/db/ids";
import {
	BackupRecord,
	type BackupRecordFields,
} from "@alchemy/db/models/backup-record.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import {
	BACKUP_SWEEP_UTC_HOUR,
	type BackupLocation,
	type BackupRecordDto,
	type BackupS3Config,
	type BackupsResponse,
	backupObjectKey,
	type DeleteBackupScope,
	DOWNLOAD_URL_TTL_SECONDS,
	type OffsiteBackupSummary,
	planMultipartParts,
	UPLOAD_PART_URL_TTL_SECONDS,
	UPLOAD_PARTS_PER_CALL,
} from "@alchemy/shared/backups-offsite";
import { getPlan, serverLimits } from "@alchemy/shared/plans";
import type { Backup } from "@alchemy/shared/protocol";
import type { Types } from "mongoose";

import { ApiHttpError, conflict, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError, rpcTimeoutFor } from "../tunnel/rpc";
import { logActivity } from "./activity";
import { noteOffsiteCopyFailure } from "./background-offsite-copy";
import type { BackupStorageService } from "./backup-storage";
import { fetchRemoteCopy } from "./offsite-fetch";
import {
	forgetMissingLocal,
	hasOffsiteCopy,
	isInFlight,
	isListed,
	settleCutOff,
	settleUnprovenCopy,
} from "./offsite-recovery";
import { roomVictims, rotationVictims } from "./offsite-rotation";
import { type OffsiteSweepResult, sweepOffsiteStorage } from "./offsite-sweep";
import { S3Client } from "./s3";
import { findUsers } from "./users";

const log = createLogger("offsite-backups");

const DAY_MS = 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;
const SWEEP_LOCK = "backup-sweep";
const SWEEP_LEASE_MS = 2 * HOUR_MS;
const SWEEP_CHECK_MS = 15 * 60_000;
const ERROR_MAX_CHARS = 500;

export type RecordLean = BackupRecordFields & { _id: Types.ObjectId };

export const offsiteDisabled = () =>
	conflict("Offsite backups are not configured", "offsite_disabled");
export const slotsFull = (slots: number) =>
	conflict(
		`All ${slots} offsite backup slots are in use; delete an offsite copy first`,
		"backup_slots_full"
	);
export const agentOffline = () =>
	conflict(
		"The server is asleep; wake it first to restore this backup",
		"agent_offline"
	);

const iso = (date: Date | null | undefined): string | null =>
	date ? new Date(date).toISOString() : null;

function locationOf(local: boolean, remote: boolean): BackupLocation | null {
	if (local && remote) {
		return "both";
	}
	if (local) {
		return "local";
	}
	return remote ? "remote" : null;
}

type Server = Pick<
	GameServerDoc,
	"_id" | "planId" | "trial" | "status" | "deletedAt"
>;

export interface OffsiteDeps {
	bus: ServerBus;
	config: BackupS3Config | null;
	fetch?: typeof fetch;
	hub: Pick<TunnelHub, "call" | "hasFeature" | "isConnected">;
	/**
	 * Add-on backup storage: the GB allowance checked before every copy,
	 * the retention rule run after it, automatic copies of schedules.
	 */
	storage?: BackupStorageService | null;
}

/**
 * Backups (v4 F2): local backups mirrored into `BackupRecord`s (so the list
 * works while the agent is offline) plus offsite copies in an
 * S3-compatible bucket, uploaded by the agent through presigned multipart
 * URLs. Every offsite operation answers 409 `offsite_disabled` without a
 * configured bucket.
 */
export class OffsiteBackupService {
	readonly s3: S3Client | null;
	/** Add-on backup storage (routes in `routes/backup-storage.ts` read it here). */
	readonly storage: BackupStorageService | null;
	private readonly deps: OffsiteDeps;
	private readonly uploading = new Set<string>();
	private timer: ReturnType<typeof setInterval> | null = null;
	private lastSweepDay = "";
	readonly instanceId =
		`backups:${process.pid}:${Math.random().toString(36).slice(2, 8)}`;

	constructor(deps: OffsiteDeps) {
		this.deps = deps;
		this.s3 = deps.config ? new S3Client(deps.config, deps.fetch) : null;
		this.storage = deps.storage ?? null;
	}

	get enabled(): boolean {
		return this.s3 !== null;
	}

	private requireS3(): S3Client {
		if (!this.s3) {
			throw offsiteDisabled();
		}
		return this.s3;
	}

	/** Offsite slots and retention of a server's plan (trials have none). */
	limits(server: Pick<GameServerDoc, "planId" | "trial">) {
		const plan = getPlan(server.planId);
		const limits = plan
			? serverLimits(plan, Boolean(server.trial?.active))
			: { backupRetentionDays: 0, backupSlots: 0 };
		return {
			retentionDays: limits.backupRetentionDays,
			slots: limits.backupSlots,
		};
	}

	/** Whether this server can copy backups offsite right now, or why not. */
	summary(
		server: Pick<GameServerDoc, "_id" | "planId" | "trial">,
		slotsUsed: number
	): OffsiteBackupSummary {
		const { retentionDays, slots } = this.limits(server);
		const serverId = server._id.toString();
		let reason: OffsiteBackupSummary["reason"] = null;
		if (!this.enabled) {
			reason = "not_configured";
		} else if (slots === 0) {
			reason = "plan_no_slots";
		} else if (
			this.deps.hub.isConnected(serverId) &&
			!this.deps.hub.hasFeature(serverId, "offsite-backups")
		) {
			reason = "agent_outdated";
		}
		return {
			enabled: reason === null,
			reason,
			retentionDays,
			slots,
			slotsUsed,
		};
	}

	private records(serverId: string): Promise<RecordLean[]> {
		return BackupRecord.find({ serverId: toObjectId(serverId) })
			.sort({ createdAt: -1 })
			.lean<RecordLean[]>()
			.exec();
	}

	private remoteCount(serverId: string): Promise<number> {
		return BackupRecord.countDocuments({
			s3Key: { $ne: null },
			serverId: toObjectId(serverId),
			uploadedAt: { $ne: null },
		}).exec();
	}

	async toDtos(records: readonly RecordLean[]): Promise<BackupRecordDto[]> {
		const users = await findUsers(records.map((record) => record.createdBy));
		return records.map((record) => this.toDto(record, users));
	}

	toDto(
		record: RecordLean | BackupRecordFields,
		users: Map<string, { id: string; name: string }> = new Map()
	): BackupRecordDto {
		const user = record.createdBy ? users.get(record.createdBy) : undefined;
		const remote = hasOffsiteCopy(record);
		return {
			createdAt: iso(record.createdAt) ?? new Date(0).toISOString(),
			createdBy: user ? { id: user.id, name: user.name } : null,
			error: record.error ?? null,
			id: record.backupId,
			localVerifiedAt: iso(record.localVerifiedAt),
			// An unfinished copy is never shown as Offsite (#187).
			location: remote ? record.location : "local",
			name: record.name,
			remote: remote
				? {
						expiresAt: iso(record.expiresAt),
						uploadedAt: iso(record.uploadedAt) ?? new Date(0).toISOString(),
					}
				: null,
			scheduleId: record.scheduleId ?? null,
			sha256: record.sha256 ?? null,
			sizeBytes: record.sizeBytes,
			status: record.status,
		};
	}

	private publish(
		serverId: string,
		record: RecordLean | null,
		deleted = false
	) {
		if (record) {
			this.deps.bus.publish(serverId, {
				deleted,
				record: this.toDto(record),
				type: "backupRecord",
			});
		}
	}

	/**
	 * Mirror one agent backup (list entry or `backup` event) into its record.
	 * Returns the updated record.
	 */
	async mirror(
		serverId: string,
		backup: Backup,
		now = new Date(),
		extra: Partial<
			Pick<BackupRecordFields, "createdBy" | "offsiteRequested">
		> = {}
	): Promise<RecordLean | null> {
		const filter = { backupId: backup.id, serverId: toObjectId(serverId) };
		const existing = await BackupRecord.findOne(filter)
			.lean<RecordLean>()
			.exec();
		const remote = existing !== null && hasOffsiteCopy(existing);
		// The server lists a download only once it is complete (#186).
		const busy =
			existing?.status === "uploading" ||
			(existing?.status === "fetching" && backup.status !== "ready");
		const reported: Record<string, unknown> = {
			name: backup.name,
			scheduleId: backup.scheduleId ?? existing?.scheduleId ?? null,
			sha256: backup.sha256 ?? existing?.sha256 ?? null,
			sizeBytes: backup.sizeBytes,
		};
		// While a copy is in flight `updatedAt` keeps its last sign of life, so
		// one that a restart cut off is recognized (`releaseCutOffCopies`).
		if (!busy) {
			reported.status = backup.status;
			// The agent does not know why a copy or a restore failed on our side:
			// that reason stays until the backup is used again.
			const kept =
				backup.status === "ready" && existing?.status === "ready"
					? existing.error
					: null;
			reported.error = backup.error ?? kept ?? null;
			reported.updatedAt = now;
		}
		// The answer to a create can be read after the event of its end: the
		// word that a backup starts never replaces what is known already.
		const starts = backup.status === "creating";
		const set: Record<string, unknown> = {
			localVerifiedAt: now,
			location: locationOf(true, remote),
			...(starts ? {} : reported),
		};
		// The agent's event can insert the record before the person who made the
		// backup is known here (#200).
		if (extra.createdBy) {
			set.createdBy = extra.createdBy;
		}
		if (extra.offsiteRequested !== undefined) {
			set.offsiteRequested = extra.offsiteRequested;
		}
		const first: Record<string, unknown> = {
			...(starts ? reported : {}),
			createdAt: new Date(backup.createdAt || now.getTime()),
			...(extra.createdBy ? {} : { createdBy: null }),
		};
		const updated = await BackupRecord.findOneAndUpdate(
			filter,
			{ $set: set, $setOnInsert: first },
			{ returnDocument: "after", upsert: true }
		)
			.lean<RecordLean>()
			.exec();
		return updated;
	}

	/**
	 * `GET /backups`: with the agent online its list is mirrored first (local
	 * copies that disappeared lose `local`), then copies a restart cut off are
	 * settled, and every record with a copy somewhere is returned.
	 */
	async list(server: Server): Promise<BackupsResponse> {
		const serverId = server._id.toString();
		const online = this.deps.hub.isConnected(serverId);
		if (online) {
			try {
				const { backups } = await this.deps.hub.call(
					serverId,
					"backup.list",
					{}
				);
				const now = new Date();
				for (const backup of backups) {
					await this.mirror(serverId, backup, now);
				}
				const present = backups.map((backup) => backup.id);
				await forgetMissingLocal(serverId, present);
				await this.forgetGoneMarks(serverId);
			} catch (error) {
				if (!(error instanceof RpcError && error.code === "agent_offline")) {
					throw error;
				}
			}
		}
		const { retentionDays } = this.limits(server);
		await settleCutOff(this.s3, { serverId }, () => retentionDays);
		const records = (await this.records(serverId)).filter(isListed);
		const slotsUsed = records.filter(hasOffsiteCopy).length;
		return {
			agentOnline: online && this.deps.hub.isConnected(serverId),
			backups: await this.toDtos(records),
			offsite: this.summary(server, slotsUsed),
		};
	}

	/** Takes "keep" marks of backups that are gone everywhere; never throws. */
	private async forgetGoneMarks(serverId: string): Promise<void> {
		await this.storage?.forgetGoneMarks(serverId).catch((error) =>
			log.warn("forgetting keep marks failed", {
				error: errorMessage(error),
				serverId,
			})
		);
	}

	/** Mirror a `backup` event; a ready backup with a pending offsite request is uploaded. */
	async onBackupEvent(serverId: string, backup: Backup): Promise<void> {
		const record = await this.mirror(serverId, backup);
		this.publish(serverId, record);
		if (
			backup.status === "ready" &&
			record?.offsiteRequested &&
			!hasOffsiteCopy(record)
		) {
			this.copyInBackground(serverId, backup.id);
		}
	}

	/** Nobody waits for this copy: its failure is logged and noted on the backup. */
	private copyInBackground(serverId: string, backupId: string): void {
		this.upload(serverId, backupId, { reason: "manual" }).catch((error) =>
			noteOffsiteCopyFailure(
				{ bus: this.deps.bus, offsite: this },
				{ backupId, serverId },
				error
			)
		);
	}

	/** Record a just-created local backup (POST /backups). */
	async recordCreated(
		serverId: string,
		backup: Backup,
		userId: string | null,
		offsite: boolean
	): Promise<BackupRecordDto> {
		const record = await this.mirror(serverId, backup, new Date(), {
			createdBy: userId,
			offsiteRequested: offsite,
		});
		this.publish(serverId, record);
		// A small backup can be ready before the answer to its create is read.
		if (offsite && (record?.status ?? backup.status) === "ready") {
			this.copyInBackground(serverId, backup.id);
		}
		const users = await findUsers([userId]);
		return record
			? this.toDto(record, users)
			: this.toDto({
					backupId: backup.id,
					createdAt: new Date(backup.createdAt),
					createdBy: userId,
					error: backup.error ?? null,
					expiresAt: null,
					localVerifiedAt: new Date(),
					location: "local",
					name: backup.name,
					offsiteRequested: offsite,
					s3Key: null,
					scheduleId: backup.scheduleId ?? null,
					serverId: toObjectId(serverId),
					sha256: backup.sha256 ?? null,
					sizeBytes: backup.sizeBytes,
					status: backup.status,
					updatedAt: new Date(),
					uploadedAt: null,
					uploadId: null,
				});
	}

	/** Default of `CreateBackupInput.offsite`: on when the server can copy offsite. */
	async defaultOffsite(server: Server): Promise<boolean> {
		const summary = this.summary(
			server,
			await this.remoteCount(server._id.toString())
		);
		return summary.enabled && summary.slotsUsed < summary.slots;
	}

	/**
	 * Copy a ready local backup offsite. Manual copies need a free slot
	 * (409 `backup_slots_full`); scheduled ones (`scheduleId`) delete the
	 * schedule's oldest remote copies after the new copy completes. Runs the multipart upload in
	 * batches of UPLOAD_PARTS_PER_CALL presigned parts; aborts on failure.
	 */
	async upload(
		serverId: string,
		backupId: string,
		options: {
			reason: "manual" | "schedule";
			scheduleId?: string;
			userId?: string | null;
		} = {
			reason: "manual",
		}
	): Promise<BackupRecordDto> {
		const s3 = this.requireS3();
		const server = await GameServer.findById(serverId).exec();
		if (!server || server.status === "deleted") {
			throw notFound("Server not found");
		}
		const { retentionDays, slots } = this.limits(server);
		if (slots === 0) {
			throw conflict(
				"This plan has no offsite backup slots",
				"backup_slots_full"
			);
		}
		if (!this.deps.hub.hasFeature(serverId, "offsite-backups")) {
			throw new ApiHttpError(
				409,
				"agent_outdated",
				"Redeploy the server to update its agent",
				{ feature: "offsite-backups" }
			);
		}
		const key = `${serverId}:${backupId}`;
		if (this.uploading.has(key)) {
			throw conflict("This backup is already being copied", "busy");
		}
		this.uploading.add(key);
		try {
			const { backups } = await this.deps.hub.call(serverId, "backup.list", {});
			const local = backups.find((backup) => backup.id === backupId);
			if (local?.status !== "ready") {
				throw notFound("No ready local backup with this id");
			}
			const mirrored = await this.mirror(serverId, local);
			const existing =
				mirrored && (await settleUnprovenCopy(s3, mirrored, retentionDays));
			if (existing && hasOffsiteCopy(existing)) {
				return this.toDto(existing);
			}
			// Rotate only after the new copy is complete: a failed upload must
			// never cost the schedule its last offsite copy.
			const victims = await this.planRoom(
				server,
				slots,
				options.scheduleId ?? null
			);
			// Add-on backup storage: refused before any upload when it does not fit.
			await this.storage?.assertRoom(
				server,
				backupId,
				local.sizeBytes,
				victims.reduce((sum, record) => sum + record.sizeBytes, 0)
			);
			const dto = await this.runUpload(
				s3,
				server,
				local,
				retentionDays,
				options
			);
			for (const record of victims) {
				await this.deleteRemote(serverId, record).catch((error) =>
					log.warn("offsite rotation failed", { error: errorMessage(error) })
				);
			}
			await this.storage
				?.applyRetention(server, backupId, (id) =>
					this.removeRemoteCopy(serverId, id)
				)
				.catch((error) =>
					log.warn("offsite retention failed", { error: errorMessage(error) })
				);
			return dto;
		} finally {
			this.uploading.delete(key);
		}
	}

	/** The remote copies to delete once a new copy completes (`roomVictims`). */
	private async planRoom(
		server: GameServerDoc,
		slots: number,
		scheduleId: string | null
	): Promise<RecordLean[]> {
		const remote = await BackupRecord.find({
			s3Key: { $ne: null },
			serverId: server._id,
			uploadedAt: { $ne: null },
		})
			.sort({ uploadedAt: 1 })
			.lean<RecordLean[]>()
			.exec();
		const kept = await this.keptIds(server._id.toString());
		const victims = roomVictims(remote, slots, scheduleId, kept);
		if (victims === "slots_full") {
			throw slotsFull(slots);
		}
		return victims;
	}

	/** Copies marked "Always keep" (add-on backup storage); none without it. */
	private async keptIds(serverId: string): Promise<ReadonlySet<string>> {
		return new Set(await this.storage?.keptBackupIds(serverId));
	}

	private async runUpload(
		s3: S3Client,
		server: GameServerDoc,
		local: Backup,
		retentionDays: number,
		options: { scheduleId?: string; userId?: string | null }
	): Promise<BackupRecordDto> {
		const serverId = server._id.toString();
		const { config } = s3;
		const objectKey = backupObjectKey(config, serverId, local.id);
		const plan = planMultipartParts(local.sizeBytes);
		const uploadId = await s3.createMultipartUpload(objectKey);
		const filter = { backupId: local.id, serverId: server._id };
		this.publish(
			serverId,
			await BackupRecord.findOneAndUpdate(
				filter,
				{
					$set: {
						error: null,
						s3Key: objectKey,
						status: "uploading",
						updatedAt: new Date(),
						uploadId,
					},
				},
				{ returnDocument: "after" }
			)
				.lean<RecordLean>()
				.exec()
		);
		try {
			const etags: { etag: string; partNumber: number }[] = [];
			for (
				let first = 1;
				first <= plan.partCount;
				first += UPLOAD_PARTS_PER_CALL
			) {
				const last = Math.min(
					plan.partCount,
					first + UPLOAD_PARTS_PER_CALL - 1
				);
				const parts: { partNumber: number; url: string }[] = [];
				for (let partNumber = first; partNumber <= last; partNumber += 1) {
					parts.push({
						partNumber,
						url: await s3.presignUploadPart(
							objectKey,
							uploadId,
							partNumber,
							UPLOAD_PART_URL_TTL_SECONDS
						),
					});
				}
				const result = await this.deps.hub.call(
					serverId,
					"backup.upload",
					{ id: local.id, partSizeBytes: plan.partSizeBytes, parts },
					{ timeoutMs: rpcTimeoutFor("backup.upload") }
				);
				if (result.sizeBytes !== local.sizeBytes) {
					throw new Error("The backup changed size while it was uploaded");
				}
				const wanted = new Set(parts.map((part) => part.partNumber));
				const got = result.parts.filter((part) => wanted.has(part.partNumber));
				if (got.length !== parts.length) {
					throw new Error("The agent did not upload every part");
				}
				etags.push(...got);
				// A sign of life for every batch: a long upload is not cut off.
				await BackupRecord.updateOne(
					{ ...filter, uploadId },
					{
						$set: {
							...(result.exclude ? { exclude: result.exclude } : {}),
							status: "uploading",
							updatedAt: new Date(),
						},
					}
				).exec();
			}
			await s3.completeMultipartUpload(objectKey, uploadId, etags);
		} catch (error) {
			await s3.abortMultipartUpload(objectKey, uploadId).catch((abortError) =>
				log.warn("multipart abort failed", {
					error: errorMessage(abortError),
				})
			);
			const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
			// Only this upload: a later one, or a finished copy, stays as it is.
			const failed = await BackupRecord.findOneAndUpdate(
				{ ...filter, uploadedAt: null, uploadId },
				{
					$set: {
						error: `Offsite copy failed: ${message}`,
						s3Key: null,
						status: "ready",
						updatedAt: new Date(),
						uploadId: null,
					},
				},
				{ returnDocument: "after" }
			)
				.lean<RecordLean>()
				.exec();
			this.publish(serverId, failed);
			await logActivity({
				message: `Offsite copy of backup "${local.name}" failed: ${message}`,
				metadata: { backupId: local.id, offsite: true },
				serverId,
				type: "backup.failed",
			});
			throw error instanceof ApiHttpError || error instanceof RpcError
				? error
				: new ApiHttpError(
						502,
						"offsite_failed",
						`Offsite copy failed: ${message}`
					);
		}
		const now = new Date();
		const done = await BackupRecord.findOneAndUpdate(
			filter,
			{
				$set: {
					error: null,
					expiresAt:
						retentionDays > 0
							? new Date(now.getTime() + retentionDays * DAY_MS)
							: null,
					location: "both",
					offsiteRequested: false,
					s3Key: objectKey,
					scheduleId: local.scheduleId ?? options.scheduleId ?? null,
					sha256: local.sha256 ?? null,
					status: "ready",
					updatedAt: now,
					uploadedAt: now,
					uploadId: null,
				},
			},
			{ returnDocument: "after" }
		)
			.lean<RecordLean>()
			.exec();
		this.publish(serverId, done);
		await logActivity({
			message: `Backup "${local.name}" copied offsite`,
			metadata: { backupId: local.id, sizeBytes: local.sizeBytes },
			serverId,
			type: "backup.offsite",
			userId: options.userId ?? null,
		});
		if (!done) {
			throw notFound("Backup record disappeared");
		}
		return this.toDto(done);
	}

	/** Delete the schedule's remote copies beyond `keepLast` (newest and kept ones stay). */
	async rotateSchedule(
		serverId: string,
		scheduleId: string,
		keepLast: number
	): Promise<number> {
		const own = await BackupRecord.find({
			s3Key: { $ne: null },
			scheduleId,
			serverId: toObjectId(serverId),
			uploadedAt: { $ne: null },
		})
			.sort({ uploadedAt: -1 })
			.lean<RecordLean[]>()
			.exec();
		const kept = await this.keptIds(serverId);
		let removed = 0;
		for (const record of rotationVictims(own, keepLast, kept)) {
			await this.deleteRemote(serverId, record);
			removed += 1;
		}
		return removed;
	}

	private async deleteRemote(
		serverId: string,
		record: RecordLean
	): Promise<void> {
		const s3 = this.requireS3();
		if (record.s3Key) {
			await s3.deleteObject(record.s3Key);
		}
		if (record.localVerifiedAt && record.location !== "remote") {
			const updated = await BackupRecord.findOneAndUpdate(
				{ _id: record._id },
				{
					$set: {
						expiresAt: null,
						location: "local",
						s3Key: null,
						updatedAt: new Date(),
						uploadedAt: null,
					},
				},
				{ returnDocument: "after" }
			)
				.lean<RecordLean>()
				.exec();
			this.publish(serverId, updated);
			return;
		}
		await BackupRecord.deleteOne({ _id: record._id }).exec();
		this.publish(serverId, record, true);
		await this.forgetGoneMarks(serverId);
	}

	/** Add-on backup storage: whether a scheduled backup is copied offsite by itself. */
	async autoOffsite(serverId: string): Promise<boolean> {
		return this.enabled && (await this.storage?.autoOffsite(serverId)) === true;
	}

	/** Removes the offsite copy of one backup (retention rule). */
	private async removeRemoteCopy(
		serverId: string,
		backupId: string
	): Promise<void> {
		const record = await this.findRecord(serverId, backupId);
		if (record && hasOffsiteCopy(record)) {
			await this.deleteRemote(serverId, record);
		}
	}

	private async findRecord(serverId: string, backupId: string) {
		return await BackupRecord.findOne({
			backupId,
			serverId: toObjectId(serverId),
		})
			.lean<RecordLean>()
			.exec();
	}

	/** The record, with an offsite copy that is proven or gone when the bucket answers. */
	private async findSettled(
		server: Server,
		backupId: string
	): Promise<RecordLean | null> {
		const record = await this.findRecord(server._id.toString(), backupId);
		return record && this.s3
			? await settleUnprovenCopy(
					this.s3,
					record,
					this.limits(server).retentionDays
				)
			: record;
	}

	/** `DELETE /backups/:backupId?scope=`. */
	async delete(
		server: Server,
		backupId: string,
		scope: DeleteBackupScope
	): Promise<void> {
		const serverId = server._id.toString();
		const record = await this.findSettled(server, backupId);
		const wantsLocal = scope !== "remote";
		const wantsRemote = scope !== "local";
		// A copy the bucket could not tell about counts: it is not lost with the
		// local one, and "delete everything" takes it as well.
		const hasRemote = Boolean(
			record?.s3Key && (record.uploadedAt || !isInFlight(record))
		);
		if (wantsLocal && (record === null || record.location !== "remote")) {
			// The agent owns the local copy (errors such as offline surface as-is).
			await this.deps.hub.call(serverId, "backup.delete", { id: backupId });
		}
		if (wantsRemote && hasRemote && record) {
			await this.deleteRemote(serverId, {
				...record,
				localVerifiedAt: wantsLocal ? null : record.localVerifiedAt,
				location: wantsLocal ? "remote" : record.location,
			});
			return;
		}
		if (!record) {
			return;
		}
		if (wantsLocal && hasRemote) {
			const updated = await BackupRecord.findOneAndUpdate(
				{ _id: record._id },
				{
					$set: {
						localVerifiedAt: null,
						location: "remote",
						updatedAt: new Date(),
					},
				},
				{ returnDocument: "after" }
			)
				.lean<RecordLean>()
				.exec();
			this.publish(serverId, updated);
			return;
		}
		if (wantsLocal) {
			await BackupRecord.deleteOne({ _id: record._id }).exec();
			this.publish(serverId, record, true);
			await this.forgetGoneMarks(serverId);
		}
	}

	/** Presigned GET of a remote copy (download 302). */
	async downloadUrl(serverId: string, backupId: string): Promise<string> {
		const s3 = this.requireS3();
		const record = await this.findRecord(serverId, backupId);
		if (!(record?.s3Key && record.uploadedAt)) {
			throw notFound("This backup has no offsite copy");
		}
		const safeName =
			record.name.replace(/[^\w .-]+/g, "_").slice(0, 80) || "backup";
		return await s3.presign("GET", record.s3Key, DOWNLOAD_URL_TTL_SECONDS, {
			"response-content-disposition": `attachment; filename="${safeName}.tar.gz"`,
		});
	}

	/**
	 * Restore: a local copy is restored directly; a remote-only one is
	 * fetched onto the VM first (`backup.fetch` with a presigned GET).
	 */
	async restore(server: Server, backupId: string): Promise<void> {
		const serverId = server._id.toString();
		const record = await this.findSettled(server, backupId);
		if (!this.deps.hub.isConnected(serverId)) {
			throw agentOffline();
		}
		if (record && record.location === "remote") {
			await fetchRemoteCopy(
				{
					hub: this.deps.hub,
					publish: (id, saved) => this.publish(id, saved),
					s3: this.requireS3(),
				},
				serverId,
				record
			);
		}
		await this.deps.hub.call(
			serverId,
			"backup.restore",
			{ id: backupId },
			{ timeoutMs: rpcTimeoutFor("backup.restore") }
		);
	}

	start(): void {
		if (this.timer || !this.s3) {
			return;
		}
		this.timer = setInterval(() => {
			this.maybeSweep().catch((error) =>
				log.warn("backup sweep failed", { error: errorMessage(error) })
			);
		}, SWEEP_CHECK_MS);
		this.timer.unref?.();
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	/** Run the sweep once a day at BACKUP_SWEEP_UTC_HOUR. */
	async maybeSweep(now = new Date()): Promise<boolean> {
		const day = now.toISOString().slice(0, 10);
		if (
			now.getUTCHours() !== BACKUP_SWEEP_UTC_HOUR ||
			this.lastSweepDay === day
		) {
			return false;
		}
		this.lastSweepDay = day;
		await this.sweep(now);
		return true;
	}

	/**
	 * Nightly sweep under a platform lock: expired remote copies, copies of
	 * servers deleted over DELETED_SERVER_BACKUP_GRACE_DAYS ago, and multipart
	 * uploads older than STALE_MULTIPART_UPLOAD_HOURS that no record tracks.
	 */
	async sweep(now = new Date()): Promise<OffsiteSweepResult> {
		const { s3 } = this;
		if (
			!(
				s3 &&
				(await acquirePlatformLock(
					SWEEP_LOCK,
					this.instanceId,
					SWEEP_LEASE_MS,
					now
				))
			)
		) {
			return { aborted: 0, expired: 0, orphaned: 0 };
		}
		try {
			return await sweepOffsiteStorage(s3, now, {
				deleteRemote: (serverId, record) => this.deleteRemote(serverId, record),
				retentionDays: async (serverId) => {
					const server = await GameServer.findById(serverId).exec();
					return server ? this.limits(server).retentionDays : 0;
				},
			});
		} finally {
			await releasePlatformLock(SWEEP_LOCK, this.instanceId).catch(
				() => undefined
			);
		}
	}
}
