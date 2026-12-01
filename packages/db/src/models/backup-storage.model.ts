import mongoose, { type Model, type Types } from "mongoose";

const { Schema } = mongoose;

/**
 * Backup storage of one server (add-on `backup-storage`): GB bought on top
 * of the plan's backup allowance, how they are paid, the retention rule of
 * offsite copies, whether scheduled backups are copied offsite by
 * themselves, and the backups marked "keep". No document: the defaults
 * (no add-on GB, automatic copies on, the plan's default rule, nothing
 * marked). Contract and rules in `@alchemy/shared/backup-storage` and
 * `@alchemy/shared/backup-retention`.
 */
export interface BackupStorageFields {
	/** Scheduled backups are copied offsite automatically. */
	autoOffsite: boolean;
	/** Add-on GB on top of the plan's allowance (0: none). */
	extraGb: number;
	/** Since when copies are refused for want of space (the owner was told once); null: not full. */
	fullSince: Date | null;
	/** Backup ids the retention rule never removes. */
	keptBackupIds: string[];
	/** How the add-on GB are paid ("plan" or "credits"); null without GB or with billing off. */
	payWith: string | null;
	/** Changes of `extraGb` so far; numbers the wallet keys of the next change. */
	quantityChanges: number;
	/**
	 * `BackupRetentionRule` as stored (parsed on read; null or invalid: the
	 * plan's default rule).
	 */
	retention: unknown;
	serverId: Types.ObjectId;
	updatedAt: Date;
}

const backupStorageSchema = new Schema<BackupStorageFields>(
	{
		autoOffsite: { default: true, type: Boolean },
		extraGb: { default: 0, min: 0, type: Number },
		fullSince: { default: null, type: Date },
		keptBackupIds: { default: [], type: [String] },
		payWith: { default: null, type: String },
		quantityChanges: { default: 0, min: 0, type: Number },
		retention: { default: null, type: Schema.Types.Mixed },
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
			unique: true,
		},
		updatedAt: { default: Date.now, type: Date },
	},
	{ collection: "backup_storage" }
);

export const BackupStorage: Model<BackupStorageFields> =
	(mongoose.models.BackupStorage as Model<BackupStorageFields> | undefined) ??
	mongoose.model<BackupStorageFields>("BackupStorage", backupStorageSchema);
