import { z } from "zod";

import {
	BackupExcludeResponseSchema,
	SetBackupExcludeInputSchema,
} from "./backup-exclude";
import {
	BackupStorageDtoSchema,
	BackupStorageQuantityResponseSchema,
	KeepBackupInputSchema,
	SetBackupStorageQuantityInputSchema,
	UpdateBackupStorageInputSchema,
} from "./backup-storage";
import {
	BackupRecordDtoSchema,
	BackupsResponseSchema,
	CreateBackupInputSchema,
} from "./backups-offsite";
import { type ApiRoute, Ok, route, SERVER_PATH as S } from "./openapi-route";

const BackupScopeQuery = z.object({
	scope: z.enum(["local", "remote", "all"]).default("all"),
});

/**
 * Backup routes, in table order: local and offsite backups, what backups
 * leave out, and the backup space add-on (`@alchemy/shared/backup-storage`:
 * allowance and usage, retention rule, extra GB, "always keep" marks).
 */
export const BACKUP_ROUTES: readonly ApiRoute[] = [
	route({
		access: "backups",
		auth: "user",
		method: "GET",
		path: `${S}/backups`,
		response: BackupsResponseSchema,
		since: "v1",
		summary: "Local and offsite backups",
		tag: "Backups",
	}),
	route({
		access: "backups",
		auth: "user",
		body: CreateBackupInputSchema,
		method: "POST",
		path: `${S}/backups`,
		response: BackupRecordDtoSchema,
		since: "v1",
		successStatus: 201,
		summary: "Create a backup",
		tag: "Backups",
	}),
	route({
		access: "backups",
		auth: "user",
		method: "POST",
		path: `${S}/backups/{backupId}/offsite`,
		response: BackupRecordDtoSchema,
		since: "v4",
		summary: "Copy a local backup offsite",
		tag: "Backups",
	}),
	route({
		access: "backups",
		agent: {
			deny: "Answers with a redirect to a short-lived signed link that works like a password; backups are downloaded in the panel.",
		},
		auth: "user",
		method: "GET",
		path: `${S}/backups/{backupId}/download`,
		responseKind: "redirect",
		since: "v4",
		summary: "Download an offsite backup (302)",
		tag: "Backups",
	}),
	route({
		access: "backups",
		agent: { destructive: true },
		auth: "user",
		method: "POST",
		path: `${S}/backups/{backupId}/restore`,
		response: Ok,
		since: "v1",
		summary: "Restore a backup",
		tag: "Backups",
	}),
	route({
		access: "backups",
		auth: "user",
		method: "DELETE",
		path: `${S}/backups/{backupId}`,
		query: BackupScopeQuery,
		response: Ok,
		since: "v1",
		summary: "Delete a backup",
		tag: "Backups",
	}),
	route({
		access: "backups",
		auth: "user",
		method: "GET",
		path: `${S}/backups/exclude`,
		response: BackupExcludeResponseSchema,
		since: "v7",
		summary: "What backups leave out",
		tag: "Backups",
	}),
	route({
		access: "backups",
		auth: "user",
		body: SetBackupExcludeInputSchema,
		method: "PUT",
		path: `${S}/backups/exclude`,
		response: BackupExcludeResponseSchema,
		since: "v7",
		summary: "Change what backups leave out",
		tag: "Backups",
	}),
	route({
		access: "backups",
		auth: "user",
		method: "GET",
		path: `${S}/backup-storage`,
		response: BackupStorageDtoSchema,
		since: "v7",
		summary:
			"Backup space: allowance, local and offsite usage, retention rule and extra GB",
		tag: "Backups",
	}),
	route({
		access: "settings",
		auth: "user",
		body: UpdateBackupStorageInputSchema,
		method: "PATCH",
		path: `${S}/backup-storage`,
		response: BackupStorageDtoSchema,
		since: "v7",
		summary:
			"Set the retention rule of offsite copies and whether scheduled backups are copied offsite",
		tag: "Backups",
	}),
	route({
		access: ["settings", "billing"],
		auth: "user",
		body: SetBackupStorageQuantityInputSchema,
		method: "PATCH",
		path: `${S}/backup-storage/quantity`,
		release: "backup-storage",
		response: BackupStorageQuantityResponseSchema,
		since: "v7",
		summary: "Buy, change or remove extra backup space (GB a month)",
		tag: "Backups",
	}),
	route({
		access: "backups",
		auth: "user",
		body: KeepBackupInputSchema,
		method: "PATCH",
		path: `${S}/backup-storage/backups/{backupId}`,
		response: BackupStorageDtoSchema,
		since: "v7",
		summary: "Mark a backup as kept so the retention rule never removes it",
		tag: "Backups",
	}),
];
