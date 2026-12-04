import type { Backup } from "@alchemy/shared/protocol";
import { MAX_BACKUP_KEEP_LAST } from "@alchemy/shared/schedules";

import { StepFailure } from "./step-errors";
import { sleep } from "./step-sleep";
import type { StepContext, StepDeps } from "./steps";

/** Backup steps of a schedule: waiting for the agent's backup, and the `keepLast` rotation. */

/**
 * Backups an agent holds before it refuses `backup.create` (MAX_BACKUPS in
 * apps/agent/src/backups.ts; equal to MAX_BACKUP_KEEP_LAST).
 */
const AGENT_MAX_BACKUPS = MAX_BACKUP_KEEP_LAST;

/** Wait for a backup to reach ready/failed via `backup` events (+ list polling fallback). */
export async function waitForBackup(
	ctx: StepContext,
	serverId: string,
	start: () => Promise<Backup>
): Promise<Backup> {
	const seen = new Map<string, Backup>();
	let resolveEvent: (() => void) | null = null;
	const unsubscribe = ctx.deps.bus.subscribe(serverId, (message) => {
		if (message.type === "backup") {
			seen.set(message.backup.id, message.backup);
			resolveEvent?.();
		}
	});
	try {
		const created = await start();
		const deadline = Date.now() + ctx.timings.backupWaitMs;
		let current = seen.get(created.id) ?? created;
		while (current.status === "creating") {
			if (Date.now() > deadline) {
				throw new StepFailure("Timed out waiting for the backup");
			}
			await Promise.race([
				new Promise<void>((resolve) => {
					resolveEvent = resolve;
				}),
				sleep(Math.min(30_000, ctx.timings.backupWaitMs), ctx.signal),
			]);
			resolveEvent = null;
			const fromEvent = seen.get(created.id);
			if (fromEvent) {
				current = fromEvent;
				continue;
			}
			if (ctx.deps.hub.isConnected(serverId)) {
				const { backups } = await ctx.deps.hub.call(
					serverId,
					"backup.list",
					{}
				);
				current = backups.find((b) => b.id === created.id) ?? current;
			}
		}
		return current;
	} finally {
		unsubscribe();
	}
}

/**
 * `keepLast` rotation (v3 H9): delete the oldest ready backups created by
 * this schedule beyond `keepLast`. Backups made by hand or by other
 * schedules are never touched. Returns how many were deleted.
 */
export async function rotateBackups(
	deps: Pick<StepDeps, "hub">,
	serverId: string,
	scheduleId: string,
	keepLast: number,
	options: { onlyWhenFull?: boolean } = {}
): Promise<number> {
	const { backups } = await deps.hub.call(serverId, "backup.list", {});
	if (options.onlyWhenFull && backups.length < AGENT_MAX_BACKUPS) {
		return 0;
	}
	const own = backups
		.filter(
			(backup) => backup.scheduleId === scheduleId && backup.status === "ready"
		)
		.sort((a, b) => b.createdAt - a.createdAt);
	let removed = 0;
	for (const backup of own.slice(keepLast)) {
		await deps.hub.call(serverId, "backup.delete", { id: backup.id });
		removed += 1;
	}
	return removed;
}
