import type { BackupExcludeSettings } from "@alchemy/shared/backup-exclude";
import type {
	BackupLocation,
	BackupRecordStatus,
} from "@alchemy/shared/backups-offsite";
import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

/**
 * A backup known to the control plane (v4 F2): the mirror of an agent-local
 * backup (`location: "local"`), its offsite copy (`"remote"`), or both.
 * Lets `GET /backups` answer while the server is hibernated.
 */
export interface BackupRecordFields {
	/** Agent backup id (unique per server). */
	backupId: string;
	createdAt: Date;
	/** User that started it; null for schedules and the system. */
	createdBy: string | null;
	error: string | null;
	/**
	 * What the backup leaves out, as the agent reported it with the upload.
	 * Null or absent: nothing, or the copy is from before the list was kept.
	 */
	exclude?: BackupExcludeSettings | null;
	/** Remote copy is deleted by the nightly sweep after this; null = kept. */
	expiresAt: Date | null;
	/**
	 * Money review #2: the final backup of a server deleted for non-payment.
	 * The sweep keeps it until `expiresAt` (the plan's retention) instead of
	 * removing it with the deleted server's other copies.
	 */
	keepAfterServerDeleted?: boolean;
	/** When the agent last listed the local copy; null = not on the VM. */
	localVerifiedAt: Date | null;
	location: BackupLocation;
	name: string;
	/** Copy offsite once the local backup is ready (set on create). */
	offsiteRequested: boolean;
	/** Object key in the bucket; null without a remote copy. */
	s3Key: string | null;
	scheduleId: string | null;
	serverId: Types.ObjectId;
	sha256: string | null;
	sizeBytes: number;
	status: BackupRecordStatus;
	updatedAt: Date;
	uploadedAt: Date | null;
	/** Multipart upload in progress (aborted by the sweep when stale). */
	uploadId: string | null;
}

const backupRecordSchema = new Schema<BackupRecordFields>(
	{
		backupId: { required: true, type: String },
		createdAt: { default: Date.now, type: Date },
		createdBy: { default: null, type: String },
		error: { default: null, type: String },
		exclude: { default: null, type: Schema.Types.Mixed },
		expiresAt: { default: null, type: Date },
		keepAfterServerDeleted: { default: false, type: Boolean },
		localVerifiedAt: { default: null, type: Date },
		location: { default: "local", type: String },
		name: { required: true, type: String },
		offsiteRequested: { default: false, type: Boolean },
		s3Key: { default: null, type: String },
		scheduleId: { default: null, type: String },
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
		},
		sha256: { default: null, type: String },
		sizeBytes: { default: 0, type: Number },
		status: { default: "ready", type: String },
		updatedAt: { default: Date.now, type: Date },
		uploadedAt: { default: null, type: Date },
		uploadId: { default: null, type: String },
	},
	{ collection: "backup_record" }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
backupRecordSchema.index({ serverId: 1, backupId: 1 }, { unique: true });
/** Nightly sweep of expired remote copies. */
backupRecordSchema.index({ expiresAt: 1 }, { sparse: true });

export type BackupRecordDoc = HydratedDocument<BackupRecordFields>;

export const BackupRecord: Model<BackupRecordFields> =
	(mongoose.models.BackupRecord as Model<BackupRecordFields> | undefined) ??
	mongoose.model<BackupRecordFields>("BackupRecord", backupRecordSchema);
