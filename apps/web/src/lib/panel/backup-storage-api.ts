import type {
	BackupStorageDto,
	BackupStorageQuantityResponse,
	SetBackupStorageQuantityInput,
	UpdateBackupStorageInput,
} from "@alchemy/shared/backup-storage";

import { request } from "@/lib/api-request";

/** Add-on backup space: allowance, usage, retention rule and extra GB; 404 on older APIs. */
export const backupStorageApi = {
	get: (id: string) =>
		request<BackupStorageDto>("GET", `/servers/${id}/backup-storage`),
	/** Marks a backup so the retention rule never removes it [backups]. */
	keep: (id: string, backupId: string, keep: boolean) =>
		request<BackupStorageDto>(
			"PATCH",
			`/servers/${id}/backup-storage/backups/${encodeURIComponent(backupId)}`,
			{ keep }
		),
	/** Extra GB and how they are paid [settings, billing]. */
	setQuantity: (id: string, input: SetBackupStorageQuantityInput) =>
		request<BackupStorageQuantityResponse>(
			"PATCH",
			`/servers/${id}/backup-storage/quantity`,
			input
		),
	/** Retention rule and automatic offsite copies [settings]. */
	update: (id: string, input: UpdateBackupStorageInput) =>
		request<BackupStorageDto>("PATCH", `/servers/${id}/backup-storage`, input),
};
