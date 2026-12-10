import type { BackupExcludeSettings } from "@alchemy/shared/backup-exclude";
import type { BackupStorageDto } from "@alchemy/shared/backup-storage";
import type { BackupsResponse } from "@alchemy/shared/backups-offsite";

// Sample data for the loading skeletons of the Backups tab. Each one is only
// ever passed as the `sample` of a SkeletonOf: Skullet measures the layout it
// gives and never shows it.

const SAMPLE_TIME = "2026-01-05T09:00:00.000Z";

export const SAMPLE_BACKUPS: BackupsResponse = {
	agentOnline: true,
	backups: [
		{
			createdAt: SAMPLE_TIME,
			createdBy: { id: "sample-member", name: "Sample member" },
			error: null,
			id: "sample-backup-1",
			localVerifiedAt: SAMPLE_TIME,
			location: "both",
			name: "backup-2026-01-05-0900",
			remote: { expiresAt: null, uploadedAt: SAMPLE_TIME },
			scheduleId: null,
			sha256: null,
			sizeBytes: 1_288_490_188,
			status: "ready",
		},
		{
			createdAt: SAMPLE_TIME,
			createdBy: null,
			error: null,
			id: "sample-backup-2",
			localVerifiedAt: SAMPLE_TIME,
			location: "local",
			name: "backup-2026-01-04-0900",
			remote: null,
			scheduleId: null,
			sha256: null,
			sizeBytes: 1_181_116_006,
			status: "ready",
		},
		{
			createdAt: SAMPLE_TIME,
			createdBy: { id: "sample-member", name: "Sample member" },
			error: null,
			id: "sample-backup-3",
			localVerifiedAt: SAMPLE_TIME,
			location: "local",
			name: "before-sample-update",
			remote: null,
			scheduleId: null,
			sha256: null,
			sizeBytes: 966_367_641,
			status: "ready",
		},
	],
	offsite: {
		enabled: true,
		reason: null,
		retentionDays: 30,
		slots: 5,
		slotsUsed: 1,
	},
};

export const SAMPLE_BACKUP_EXCLUDE: BackupExcludeSettings = {
	patterns: [],
	presets: ["logs", "crash-reports"],
};

export const SAMPLE_BACKUP_STORAGE: BackupStorageDto = {
	allowance: { extraGb: 0, includedGb: 10, keptBackups: 5, totalGb: 10 },
	autoOffsite: true,
	full: false,
	keptBackupIds: [],
	offsite: { enabled: true, reason: null },
	retention: { count: 5, kind: "keep-last" },
	retentionDays: 30,
	retentionWouldRemove: [],
	usage: {
		local: { bytes: 3_435_973_836, count: 3 },
		offsite: { bytes: 1_288_490_188, count: 1 },
	},
};
