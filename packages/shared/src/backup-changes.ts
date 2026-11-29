import { z } from "zod";

/**
 * "Only if something changed" backup steps (parity gap 5, agent feature
 * "backup-changes").
 *
 * Change signal, decided on the agent (see apps/agent/src/backup-changes.ts):
 * 1. A fingerprint of the data folder: sha256 over the type, size, modified
 *    time, change time and path of every entry a backup archives (the same
 *    `find` as the backup itself, run as the game's file owner). It is
 *    recorded when a scheduled backup starts. Equal fingerprints mean
 *    nothing changed.
 * 2. A running game rewrites some files on its own (Minecraft saves
 *    `level.dat` every few minutes even with nobody online), so a changed
 *    fingerprint alone would almost never skip. When the game has run
 *    without a break since that backup, every player check saw nobody
 *    online, and nobody changed files from the panel or SFTP or sent a
 *    console command other than say, list or save, the change is the game's
 *    own saving and the backup is skipped too.
 * Anything the agent cannot vouch for (no earlier backup of this schedule,
 * agent restarted, unknown player count, a failed check) counts as changed:
 * a skipped backup must never lose work.
 */

/** Log text of a backup step that was skipped (the run log shows it as is). */
export const BACKUP_NOTHING_CHANGED = "Skipped: nothing changed";

/** Agent budget for the fingerprint walk; past it the answer is "changed". */
export const BACKUP_FINGERPRINT_TIMEOUT_MS = 20_000;

/** Control-plane timeout of `backup.changes` (walk budget plus slack). */
export const BACKUP_CHANGES_RPC_TIMEOUT_MS = 45_000;

export const BackupChangesParamsSchema = z.object({
	/** Compare against the newest backup this schedule started. */
	scheduleId: z.string().min(1).max(128),
});
export type BackupChangesParams = z.infer<typeof BackupChangesParamsSchema>;

/**
 * Why the agent answered as it did. Unknown values from newer agents must be
 * accepted by older control planes, so this is a plain string on the wire;
 * these are the values this version sends.
 */
export const BACKUP_CHANGE_REASONS = [
	/** No earlier ready backup of this schedule with a recorded fingerprint. */
	"no_previous_backup",
	/** The fingerprint walk failed or ran out of time. */
	"check_failed",
	/** Same fingerprint as at the last backup. */
	"no_file_changed",
	/** Files changed and the game ran with nobody online the whole time. */
	"only_game_saves",
	/** Files were changed from the panel, SFTP, a restore or a console command. */
	"owner_changes",
	/** Files changed and players were online (or the count was unknown). */
	"files_changed",
] as const;
export type BackupChangeReason = (typeof BACKUP_CHANGE_REASONS)[number];

export const BackupChangesResultSchema = z.object({
	changed: z.boolean(),
	reason: z.string().max(64),
});
export type BackupChangesResult = z.infer<typeof BackupChangesResultSchema>;

const REASON_TEXT: Record<BackupChangeReason, string> = {
	check_failed: "could not check the files, backed up to be safe",
	files_changed: "files changed while players were online",
	no_file_changed: "no file changed since the last backup",
	no_previous_backup: "no earlier backup from this schedule to compare with",
	only_game_saves: "nobody played since the last backup",
	owner_changes: "files or the world were changed from the panel or SFTP",
};

/** Plain words for a run log; unknown reasons (newer agents) pass through. */
export function describeBackupChange(reason: string): string {
	return (REASON_TEXT as Record<string, string>)[reason] ?? reason;
}
