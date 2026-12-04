import { z } from "zod";

/** Disk levels of the game data volume (v3 H9): thresholds, the agent's disk event, and the backup free space rules. */

/** Disk usage thresholds (percent of the Volume) that raise a `disk` event. */
export const DISK_LEVELS = [85, 95, 98] as const;
export const DiskLevelSchema = z.union([
	z.literal(85),
	z.literal(95),
	z.literal(98),
]);
export type DiskLevel = z.infer<typeof DiskLevelSchema>;
/** At or above this usage the agent refuses uploads, extracts and backups with `disk_full`. */
export const DISK_FULL_PERCENT = 98;
/**
 * Hysteresis: after crossing level L upward, the level is only considered
 * cleared (and re-armed) once usage drops below `L - DISK_HYSTERESIS_PERCENT`.
 */
export const DISK_HYSTERESIS_PERCENT = 2;
/** Backups need `freeBytes >= max(lastBackupSize * this, Volume * BACKUP_MIN_FREE_RATIO)`. */
export const BACKUP_FREE_SPACE_FACTOR = 1.2;
export const BACKUP_MIN_FREE_RATIO = 0.1;
/** Recursive `du` runs at most this often (and on demand), under nice/ionice. */
export const DU_INTERVAL_MS = 30 * 60_000;

/**
 * `disk` agent event (feature "disk-events"): sent when usage crosses a
 * {@link DISK_LEVELS} threshold upward, and with the highest still-active
 * level (or `null` once all levels cleared) when it falls back below a
 * threshold minus the hysteresis. `usedPct` is 0-100 (one decimal).
 */
export const DiskEventSchema = z.object({
	event: z.literal("disk"),
	level: DiskLevelSchema.nullable(),
	usedPct: z.number().min(0).max(100),
});
export type DiskEvent = z.infer<typeof DiskEventSchema>;

/** The highest {@link DISK_LEVELS} threshold `usedPct` reaches, or null. */
export function diskLevelFor(usedPct: number): DiskLevel | null {
	let reached: DiskLevel | null = null;
	for (const level of DISK_LEVELS) {
		if (usedPct >= level) {
			reached = level;
		}
	}
	return reached;
}
