import { toObjectId } from "@alchemy/db/ids";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import {
	BackupStorage,
	type BackupStorageFields,
} from "@alchemy/db/models/backup-storage.model";
import {
	type AddonPayWith,
	AddonPayWithSchema,
} from "@alchemy/shared/addon-catalog";
import {
	type BackupRetentionRule,
	BackupRetentionRuleSchema,
	type RetentionCopy,
} from "@alchemy/shared/backup-retention";
import type { BackupUsageEntry } from "@alchemy/shared/backup-storage";

/**
 * Where the backup storage settings of a server live (`backup_storage`
 * collection), and where the backups it counts come from (`BackupRecord`,
 * the mirror of local backups and offsite copies). Memory versions for
 * tests and for a preview without a database.
 */

/** The settings of one server, parsed. */
export interface BackupStorageSettings {
	autoOffsite: boolean;
	extraGb: number;
	/** Since when copies are refused for want of space (owner notified once); null: not full. */
	fullSince: Date | null;
	keptBackupIds: string[];
	payWith: AddonPayWith | null;
	/** Changes of `extraGb` so far (wallet keys of a change are numbered by it). */
	quantityChanges: number;
	/** Null: the plan's default rule. */
	retention: BackupRetentionRule | null;
}

/** A server without a document. */
export const DEFAULT_BACKUP_STORAGE_SETTINGS: Readonly<BackupStorageSettings> =
	{
		autoOffsite: true,
		extraGb: 0,
		fullSince: null,
		keptBackupIds: [],
		payWith: null,
		quantityChanges: 0,
		retention: null,
	};

export type BackupStorageChange = Partial<
	Pick<
		BackupStorageSettings,
		| "autoOffsite"
		| "extraGb"
		| "fullSince"
		| "payWith"
		| "quantityChanges"
		| "retention"
	>
>;

export interface BackupStorageStore {
	get: (serverId: string) => Promise<BackupStorageSettings>;
	/** Marks or unmarks one backup as "keep" (no change when already so). */
	setKept: (
		serverId: string,
		backupId: string,
		keep: boolean
	) => Promise<BackupStorageSettings>;
	update: (
		serverId: string,
		change: BackupStorageChange
	) => Promise<BackupStorageSettings>;
}

/** Reads a stored document; anything malformed falls back to its default. */
export function parseBackupStorage(
	raw: Partial<BackupStorageFields> | null | undefined
): BackupStorageSettings {
	if (!raw) {
		return { ...DEFAULT_BACKUP_STORAGE_SETTINGS, keptBackupIds: [] };
	}
	const payWith = AddonPayWithSchema.safeParse(raw.payWith);
	const retention = BackupRetentionRuleSchema.safeParse(raw.retention);
	const extraGb =
		typeof raw.extraGb === "number" && Number.isFinite(raw.extraGb)
			? Math.max(0, Math.floor(raw.extraGb))
			: 0;
	return {
		autoOffsite: raw.autoOffsite !== false,
		extraGb,
		fullSince: raw.fullSince instanceof Date ? raw.fullSince : null,
		keptBackupIds: Array.isArray(raw.keptBackupIds)
			? raw.keptBackupIds.filter((id) => typeof id === "string")
			: [],
		payWith: payWith.success ? payWith.data : null,
		quantityChanges:
			typeof raw.quantityChanges === "number" &&
			Number.isFinite(raw.quantityChanges)
				? Math.max(0, Math.floor(raw.quantityChanges))
				: 0,
		retention: retention.success ? retention.data : null,
	};
}

/** The MongoDB store (one document per server, created on the first change). */
export class MongoBackupStorageStore implements BackupStorageStore {
	async get(serverId: string): Promise<BackupStorageSettings> {
		const doc = await BackupStorage.findOne({ serverId: toObjectId(serverId) })
			.lean<BackupStorageFields>()
			.exec();
		return parseBackupStorage(doc);
	}

	async setKept(
		serverId: string,
		backupId: string,
		keep: boolean
	): Promise<BackupStorageSettings> {
		const doc = await BackupStorage.findOneAndUpdate(
			{ serverId: toObjectId(serverId) },
			{
				...(keep
					? { $addToSet: { keptBackupIds: backupId } }
					: { $pull: { keptBackupIds: backupId } }),
				$set: { updatedAt: new Date() },
			},
			{ returnDocument: "after", upsert: true }
		)
			.lean<BackupStorageFields>()
			.exec();
		return parseBackupStorage(doc);
	}

	async update(
		serverId: string,
		change: BackupStorageChange
	): Promise<BackupStorageSettings> {
		const doc = await BackupStorage.findOneAndUpdate(
			{ serverId: toObjectId(serverId) },
			{ $set: { ...change, updatedAt: new Date() } },
			{ returnDocument: "after", upsert: true }
		)
			.lean<BackupStorageFields>()
			.exec();
		return parseBackupStorage(doc);
	}
}

/** In-memory store (tests; a preview without a database). */
export class MemoryBackupStorageStore implements BackupStorageStore {
	private readonly items = new Map<string, BackupStorageSettings>();

	get(serverId: string): Promise<BackupStorageSettings> {
		const item = this.items.get(serverId);
		return Promise.resolve(
			item
				? { ...item, keptBackupIds: [...item.keptBackupIds] }
				: parseBackupStorage(null)
		);
	}

	async setKept(
		serverId: string,
		backupId: string,
		keep: boolean
	): Promise<BackupStorageSettings> {
		const current = await this.get(serverId);
		const others = current.keptBackupIds.filter((id) => id !== backupId);
		const next = {
			...current,
			keptBackupIds: keep ? [...others, backupId] : others,
		};
		this.items.set(serverId, next);
		return this.get(serverId);
	}

	async update(
		serverId: string,
		change: BackupStorageChange
	): Promise<BackupStorageSettings> {
		const current = await this.get(serverId);
		this.items.set(serverId, { ...current, ...change });
		return this.get(serverId);
	}
}

/** Takes the "keep" mark of every backup that has no copy left anywhere (#201). */
export async function dropGoneMarks(
	{ backups, store }: { backups: BackupListSource; store: BackupStorageStore },
	serverId: string
): Promise<void> {
	const { keptBackupIds } = await store.get(serverId);
	if (keptBackupIds.length === 0) {
		return;
	}
	const known = new Set(
		(await backups.list(serverId)).map((backup) => backup.id)
	);
	for (const id of keptBackupIds) {
		if (!known.has(id)) {
			await store.setKept(serverId, id, false);
		}
	}
}

/** A backup as the allowance and the retention rule see it. */
export type StoredBackup = BackupUsageEntry & RetentionCopy;

export interface BackupListSource {
	list: (serverId: string) => Promise<StoredBackup[]>;
}

/** The server's backup records (local mirror and offsite copies). */
export class MongoBackupListSource implements BackupListSource {
	async list(serverId: string): Promise<StoredBackup[]> {
		const records = await BackupRecord.find({ serverId: toObjectId(serverId) })
			.select({
				backupId: 1,
				createdAt: 1,
				location: 1,
				s3Key: 1,
				sizeBytes: 1,
				uploadedAt: 1,
			})
			.lean()
			.exec();
		return records.map((record) => ({
			createdAt: new Date(record.createdAt).getTime(),
			id: record.backupId,
			local: record.location !== "remote",
			remote: Boolean(record.s3Key && record.uploadedAt),
			sizeBytes: record.sizeBytes,
		}));
	}
}
