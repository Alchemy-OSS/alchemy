import { clockIn, zonedDate } from "@/lib/time-zone";

/** "backup-2026-11-20-0930": the name a new backup is offered, by the reader's clock. */
export function defaultBackupName(timeZone: string, now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	const { day, month, year } = zonedDate(now, timeZone);
	const clock = clockIn(now, timeZone).replace(":", "");
	return `backup-${year}-${pad(month)}-${pad(day)}-${clock}`;
}
