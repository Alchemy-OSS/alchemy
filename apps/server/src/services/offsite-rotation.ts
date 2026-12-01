/**
 * Which offsite copies a slot rotation removes. Copies marked "Always keep"
 * (add-on backup storage, `keptBackupIds`) are never chosen: they still use
 * a slot, but neither a scheduled copy that needs room nor a schedule's
 * `keepLast` rotation removes them.
 */

/** The fields of an offsite copy the rotation reads. */
export interface RotatableCopy {
	backupId: string;
	scheduleId?: string | null;
}

/** Why no room can be made: a manual copy, or too few copies that may go. */
export type RoomRefusal = "slots_full";

/**
 * The copies to delete once a new copy completes (`remote` sorted oldest
 * first): none while a slot is free; with every slot used, a scheduled copy
 * replaces the schedule's oldest copies that are not kept (it holds one slot
 * over the limit while it uploads). A manual copy, or a schedule without
 * enough copies that may go, is refused.
 */
export function roomVictims<T extends RotatableCopy>(
	remote: readonly T[],
	slots: number,
	scheduleId: string | null,
	kept: ReadonlySet<string>
): T[] | RoomRefusal {
	if (remote.length < slots) {
		return [];
	}
	if (!scheduleId) {
		return "slots_full";
	}
	const own = remote.filter(
		(copy) => copy.scheduleId === scheduleId && !kept.has(copy.backupId)
	);
	const excess = remote.length - slots + 1;
	return own.length < excess ? "slots_full" : own.slice(0, excess);
}

/**
 * A schedule's copies beyond `keepLast` (`own` sorted newest first). Kept
 * copies are left out before counting, so they neither go nor push a newer
 * copy out.
 */
export function rotationVictims<T extends RotatableCopy>(
	own: readonly T[],
	keepLast: number,
	kept: ReadonlySet<string>
): T[] {
	return own.filter((copy) => !kept.has(copy.backupId)).slice(keepLast);
}
