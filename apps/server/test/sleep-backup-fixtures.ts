import type { Backup } from "@alchemy/shared/protocol";
import { AUTO_SLEEP_BACKUP_SCHEDULE_ID } from "@alchemy/shared/schedules";

/** Backups and times shared by the tests of the backup before sleep. */

export const MIB = 1024 * 1024;
export const GIB = 1024 * MIB;
export const VM_CREATED_AT = new Date("2026-11-28T10:00:00.000Z");

/** Epoch ms `minutes` (and `seconds`) after the VM was created. */
export function at(minutes: number, seconds = 0): number {
	return VM_CREATED_AT.getTime() + minutes * 60_000 + seconds * 1000;
}

export function backup(fields: Partial<Backup> = {}): Backup {
	return {
		createdAt: at(0),
		id: "b",
		name: "Backup",
		sizeBytes: 50 * MIB,
		status: "ready",
		...fields,
	};
}

export function auto(id: string, createdAt: number): Backup {
	return backup({ createdAt, id, scheduleId: AUTO_SLEEP_BACKUP_SCHEDULE_ID });
}
