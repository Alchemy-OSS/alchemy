import type { Backup } from "@alchemy/shared/protocol";
import { MAX_BACKUP_KEEP_LAST } from "@alchemy/shared/schedules";

import { RpcError } from "../tunnel/rpc";
import { StepFailure } from "./step-errors";
import { sleep } from "./step-sleep";
import type { StepContext, StepDeps } from "./steps";

/** Backup steps of a schedule: waiting for the agent's backup, and the `keepLast` rotation. */

/**
 * Backups an agent holds before it refuses `backup.create` (MAX_BACKUPS in
 * apps/agent/src/backups.ts; equal to MAX_BACKUP_KEEP_LAST).
 */
const AGENT_MAX_BACKUPS = MAX_BACKUP_KEEP_LAST;

/** Longest wait for a `backup` event before the agent's list is read. */
const LIST_POLL_MS = 30_000;

/** The agent's list, or null while it cannot answer (offline, too slow). */
async function listedBackups(
	deps: Pick<StepDeps, "hub">,
	serverId: string
): Promise<Backup[] | null> {
	if (!deps.hub.isConnected(serverId)) {
		return null;
	}
	try {
		const { backups } = await deps.hub.call(serverId, "backup.list", {});
		return backups;
	} catch (error) {
		if (error instanceof RpcError) {
			return null;
		}
		throw error;
	}
}

/**
 * Wait for a backup to reach ready/failed via `backup` events. The agent's
 * list is read as well: the last event can be lost when the connection drops,
 * and a "creating" event says nothing about the end (#188).
 */
export async function waitForBackup(
	ctx: StepContext,
	serverId: string,
	start: () => Promise<Backup>
): Promise<Backup> {
	const finished = new Map<string, Backup>();
	let resolveEvent: (() => void) | null = null;
	const unsubscribe = ctx.deps.bus.subscribe(serverId, (message) => {
		if (message.type === "backup" && message.backup.status !== "creating") {
			finished.set(message.backup.id, message.backup);
			resolveEvent?.();
		}
	});
	try {
		const created = await start();
		const deadline = Date.now() + ctx.timings.backupWaitMs;
		let current = finished.get(created.id) ?? created;
		while (current.status === "creating") {
			if (Date.now() > deadline) {
				throw new StepFailure("Timed out waiting for the backup");
			}
			await Promise.race([
				new Promise<void>((resolve) => {
					resolveEvent = resolve;
				}),
				sleep(Math.min(LIST_POLL_MS, ctx.timings.backupWaitMs), ctx.signal),
			]);
			resolveEvent = null;
			const listed = finished.has(created.id)
				? null
				: await listedBackups(ctx.deps, serverId);
			// An event that arrived during the call is newer than the list.
			current =
				finished.get(created.id) ??
				listed?.find((backup) => backup.id === created.id) ??
				current;
		}
		return current;
	} finally {
		unsubscribe();
	}
}

/**
 * `keepLast` rotation (v3 H9): delete the oldest ready backups created by
 * this schedule beyond `keepLast`. Backups made by hand or by other
 * schedules are never touched. With `onlyWhenFull` (before a new backup, when
 * the agent has no place left) only as many go as the new one needs: it can
 * still fail, and then the others are all the schedule has (#185). Returns
 * how many were deleted.
 */
export async function rotateBackups(
	deps: Pick<StepDeps, "hub">,
	serverId: string,
	scheduleId: string,
	keepLast: number,
	options: { onlyWhenFull?: boolean } = {}
): Promise<number> {
	const { backups } = await deps.hub.call(serverId, "backup.list", {});
	const beyond = backups
		.filter(
			(backup) => backup.scheduleId === scheduleId && backup.status === "ready"
		)
		.sort((a, b) => b.createdAt - a.createdAt)
		.slice(keepLast);
	let victims = beyond;
	if (options.onlyWhenFull) {
		// Failed backups take no place on the agent.
		const used = backups.filter((backup) => backup.status !== "failed").length;
		const needed = used - AGENT_MAX_BACKUPS + 1;
		victims = needed > 0 ? beyond.slice(-needed) : [];
	}
	let removed = 0;
	for (const backup of victims) {
		await deps.hub.call(serverId, "backup.delete", { id: backup.id });
		removed += 1;
	}
	return removed;
}
