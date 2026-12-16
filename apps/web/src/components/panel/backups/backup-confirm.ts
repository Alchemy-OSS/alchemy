import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";

/** What the shared confirmation of the Backups tab is asking about. */
export type BackupConfirm =
	| { backup: BackupRecordDto; kind: "delete" }
	| { backup: BackupRecordDto; kind: "restore" }
	| { kind: "bulk" }
	| null;
