import { toObjectId } from "@alchemy/db/ids";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { ServerMetric } from "@alchemy/db/models/server-metric.model";
import {
	BACKUP_FREE_SPACE_FACTOR,
	BACKUP_MIN_FREE_RATIO,
	DISK_FULL_PERCENT,
} from "@alchemy/shared/disk";
import { MIN_BILLED_RUNNING_MINUTES_PER_VM } from "@alchemy/shared/plans";
import type { Backup } from "@alchemy/shared/protocol";
import {
	AUTO_SLEEP_BACKUP_KEEP_LAST,
	AUTO_SLEEP_BACKUP_SCHEDULE_ID,
	MAX_BACKUP_KEEP_LAST,
} from "@alchemy/shared/schedules";

import { createLogger, errorMessage } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError } from "../tunnel/rpc";
import { type ActivityInput, logActivity } from "./activity";

const log = createLogger("sleep-backup");

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** One billed VM hour (running time is billed in whole started hours). */
export const BILLED_HOUR_MS = MIN_BILLED_RUNNING_MINUTES_PER_VM * MINUTE_MS;
/**
 * Time kept free after the backup for the rest of the sleep: the graceful
 * game stop (the worker allows 90 s for it) plus 60 s for sync, unmount and
 * the VM deletion.
 */
export const SLEEP_BACKUP_SHUTDOWN_RESERVE_MS = 150 * SECOND_MS;
/** A budget below this is not worth starting a backup for. */
export const SLEEP_BACKUP_MIN_BUDGET_MS = 30 * SECOND_MS;
/** Longest wait for the backup, even early in a billed hour. */
export const SLEEP_BACKUP_MAX_BUDGET_MS = 10 * MINUTE_MS;
/**
 * Backups an agent holds before it refuses `backup.create` (MAX_BACKUPS in
 * apps/agent/src/backups.ts; equal to MAX_BACKUP_KEEP_LAST). Failed entries
 * do not count.
 */
const AGENT_MAX_BACKUPS = MAX_BACKUP_KEEP_LAST;
/** Slots an automatic backup always leaves free for the owner. */
const OWNER_FREE_SLOTS = 1;
const POLL_MS = 5 * SECOND_MS;
const MIN_RPC_TIMEOUT_MS = SECOND_MS;
/** Activity types that are sleep or wake requests, not changes to the world. */
const NOT_A_CHANGE = [
	"server.autowake",
	"server.hibernate",
	"server.public_wake",
	"server.wake",
];

/** Activity type of an automatic backup that was made. */
export const SLEEP_BACKUP_MADE_TYPE = "backup.auto_sleep";
/** Activity type of an automatic backup skipped for time or space. */
export const SLEEP_BACKUP_SKIPPED_TYPE = "backup.auto_sleep_skipped";

/**
 * Milliseconds the backup before sleep may take so the VM is gone before
 * its current billed hour ends, keeping {@link SLEEP_BACKUP_SHUTDOWN_RESERVE_MS}
 * for the shutdown itself. 0 when the budget is below
 * {@link SLEEP_BACKUP_MIN_BUDGET_MS} or the VM's start is unknown.
 */
export function sleepBackupBudgetMs(
	vmCreatedAt: Date | null | undefined,
	now: number
): number {
	if (!vmCreatedAt) {
		return 0;
	}
	const created = new Date(vmCreatedAt).getTime();
	const elapsed = now - created;
	if (!(elapsed >= 0)) {
		return 0;
	}
	const hours = Math.max(1, Math.ceil(elapsed / BILLED_HOUR_MS));
	const left = created + hours * BILLED_HOUR_MS - now;
	const budget = Math.min(
		SLEEP_BACKUP_MAX_BUDGET_MS,
		left - SLEEP_BACKUP_SHUTDOWN_RESERVE_MS
	);
	return budget >= SLEEP_BACKUP_MIN_BUDGET_MS ? budget : 0;
}

/** `Before sleep 2026-11-28 21:40 UTC`. */
export function sleepBackupName(now: number): string {
	return `Before sleep ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function isAutoSleepBackup(backup: Pick<Backup, "scheduleId">): boolean {
	return backup.scheduleId === AUTO_SLEEP_BACKUP_SCHEDULE_ID;
}

/** Ready automatic backups, newest first. */
function readyAutoBackups(backups: readonly Backup[]): Backup[] {
	return backups
		.filter((backup) => isAutoSleepBackup(backup) && backup.status === "ready")
		.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Automatic backups to delete BEFORE creating a new one so that at least
 * {@link OWNER_FREE_SLOTS} slot stays free after it, oldest first. Null
 * when the automatic backups alone cannot make room (the owner's and the
 * schedules' backups are never deleted).
 */
export function autoBackupsToFree(backups: readonly Backup[]): Backup[] | null {
	const used = backups.filter((backup) => backup.status !== "failed").length;
	const excess = used + 1 - (AGENT_MAX_BACKUPS - OWNER_FREE_SLOTS);
	if (excess <= 0) {
		return [];
	}
	const oldestFirst = readyAutoBackups(backups).reverse();
	return oldestFirst.length >= excess ? oldestFirst.slice(0, excess) : null;
}

/** Ready automatic backups beyond {@link AUTO_SLEEP_BACKUP_KEEP_LAST}. */
export function autoBackupsToRotate(backups: readonly Backup[]): Backup[] {
	return readyAutoBackups(backups).slice(AUTO_SLEEP_BACKUP_KEEP_LAST);
}

/**
 * Free bytes a backup needs on agents with "disk-events": 1.2x the last
 * ready backup and at least 10% of the Volume (`backupSpaceNeeded` in
 * apps/agent/src/backups.ts).
 */
export function backupSpaceNeeded(
	lastBackupBytes: number,
	totalBytes: number
): number {
	return Math.ceil(
		Math.max(
			lastBackupBytes * BACKUP_FREE_SPACE_FACTOR,
			totalBytes * BACKUP_MIN_FREE_RATIO
		)
	);
}

/** Why the disk can not take a backup now, or null when it can (or is unknown). */
export function diskTooFull(
	stats: { diskTotalBytes: number; diskUsedBytes: number } | null | undefined,
	lastBackupBytes: number
): string | null {
	if (!(stats && stats.diskTotalBytes > 0)) {
		return null;
	}
	const usedPct = (stats.diskUsedBytes / stats.diskTotalBytes) * 100;
	if (usedPct >= DISK_FULL_PERCENT) {
		return `the disk is ${Math.round(usedPct)}% full`;
	}
	const free = stats.diskTotalBytes - stats.diskUsedBytes;
	if (free < backupSpaceNeeded(lastBackupBytes, stats.diskTotalBytes)) {
		return "there is not enough free disk space";
	}
	return null;
}

/**
 * Production `changedSince`: true unless player counts were measured since
 * `since`, none was above 0, and no person changed anything (activity with
 * a user other than sleep / wake requests).
 */
export async function changedSinceInDb(
	serverId: string,
	since: Date
): Promise<boolean> {
	const id = toObjectId(serverId);
	const [measured, played, touched] = await Promise.all([
		ServerMetric.exists({
			at: { $gte: since },
			playersMax: { $ne: null },
			serverId: id,
		}).exec(),
		ServerMetric.exists({
			at: { $gte: since },
			playersMax: { $gt: 0 },
			serverId: id,
		}).exec(),
		ActivityLog.exists({
			createdAt: { $gte: since },
			serverId: id,
			type: { $nin: NOT_A_CHANGE },
			userId: { $ne: null },
		}).exec(),
	]);
	return !measured || Boolean(played) || Boolean(touched);
}

export interface SleepBackupDeps {
	bus: Pick<ServerBus, "getPlayers" | "subscribe">;
	/**
	 * Whether the game ran with players, or a person changed something,
	 * since `since` (default {@link changedSinceInDb}). True when unknown.
	 */
	changedSince?: (serverId: string, since: Date) => Promise<boolean>;
	hub: Pick<TunnelHub, "call" | "isConnected"> &
		Partial<Pick<TunnelHub, "hasFeature">>;
	/** Default `logActivity` (tests inject a recorder). */
	logActivity?: (entry: ActivityInput) => Promise<void>;
	/** Clock (tests). */
	now?: () => number;
	/** `backup.list` poll interval while waiting (default 5 s). */
	pollMs?: number;
}

/** The server fields the backup before sleep reads. */
export interface SleepBackupServer {
	_id: { toString: () => string };
	/** Absent (older documents) = on. */
	autoBackupOnSleep?: boolean | null;
	vmCreatedAt?: Date | null;
}

export type SleepBackupOutcome =
	| "disabled"
	| "failed"
	| "fresh"
	| "made"
	| "offline"
	| "skipped_space"
	| "skipped_time"
	| "unsupported";

class OutOfTime extends Error {}

/**
 * v8: the automatic backup taken just before a server goes to sleep
 * (setting `autoBackupOnSleep`, default on). Best effort within a time
 * budget that keeps the VM inside its billed hour: it never throws, and
 * every skip is a line in the sleep job's log.
 */
export class SleepBackupService {
	private readonly deps: SleepBackupDeps;

	constructor(deps: SleepBackupDeps) {
		this.deps = deps;
	}

	private now(): number {
		return this.deps.now?.() ?? Date.now();
	}

	private async activity(
		serverId: string,
		type: string,
		message: string,
		metadata: Record<string, unknown>
	): Promise<void> {
		const write = this.deps.logActivity ?? logActivity;
		try {
			await write({ message, metadata, serverId, type, userId: null });
		} catch (error) {
			log.warn("could not write activity", {
				error: errorMessage(error),
				serverId,
			});
		}
	}

	/** Run before the sleep's shutdown. Never throws. */
	async run(
		server: SleepBackupServer,
		line: (text: string) => void,
		signal: AbortSignal = new AbortController().signal
	): Promise<SleepBackupOutcome> {
		const serverId = server._id.toString();
		try {
			return await this.attempt(server, serverId, line, signal);
		} catch (error) {
			line(
				`Backup before sleep failed (${errorMessage(error)}); going to sleep.`
			);
			return "failed";
		}
	}

	private async attempt(
		server: SleepBackupServer,
		serverId: string,
		line: (text: string) => void,
		signal: AbortSignal
	): Promise<SleepBackupOutcome> {
		const { hub } = this.deps;
		if (server.autoBackupOnSleep === false) {
			line("Backup before sleep is turned off for this server.");
			return "disabled";
		}
		if (!hub.isConnected(serverId)) {
			line("Backup before sleep skipped: the agent is not connected.");
			return "offline";
		}
		if (!hub.hasFeature?.(serverId, "disk-events")) {
			line(
				"Backup before sleep skipped: the agent is too old to tag automatic backups."
			);
			return "unsupported";
		}
		const start = this.now();
		const budget = sleepBackupBudgetMs(server.vmCreatedAt, start);
		if (budget === 0) {
			line(
				"Backup before sleep skipped: not enough time left in the billed hour."
			);
			await this.activity(
				serverId,
				SLEEP_BACKUP_SKIPPED_TYPE,
				"No backup before sleep: there was not enough time left before the next billed hour",
				{ reason: "time" }
			);
			return "skipped_time";
		}
		const deadline = start + budget;
		line(
			`Backup before sleep: up to ${Math.round(budget / SECOND_MS)} s before the billed hour ends.`
		);
		try {
			return await this.backUp(serverId, deadline, line, signal);
		} catch (error) {
			if (!(error instanceof OutOfTime)) {
				throw error;
			}
			line(
				"Backup before sleep did not finish in time; going to sleep anyway."
			);
			await this.activity(
				serverId,
				SLEEP_BACKUP_SKIPPED_TYPE,
				"The backup before sleep did not finish in time; the server went to sleep anyway so it is not billed for another hour",
				{ reason: "time" }
			);
			return "skipped_time";
		}
	}

	private timeout(deadline: number): number {
		const left = deadline - this.now();
		if (left <= 0) {
			throw new OutOfTime();
		}
		return Math.max(MIN_RPC_TIMEOUT_MS, left);
	}

	private async list(serverId: string, deadline: number): Promise<Backup[]> {
		const { backups } = await this.deps.hub.call(
			serverId,
			"backup.list",
			{},
			{ timeoutMs: this.timeout(deadline) }
		);
		return backups;
	}

	private async remove(
		serverId: string,
		backups: readonly Backup[],
		deadline: number
	): Promise<void> {
		for (const backup of backups) {
			await this.deps.hub.call(
				serverId,
				"backup.delete",
				{ id: backup.id },
				{ timeoutMs: this.timeout(deadline) }
			);
		}
	}

	private async skippedForSpace(
		serverId: string,
		line: (text: string) => void,
		why: string
	): Promise<SleepBackupOutcome> {
		line(`Backup before sleep skipped: ${why}.`);
		await this.activity(
			serverId,
			SLEEP_BACKUP_SKIPPED_TYPE,
			`No backup before sleep: ${why}`,
			{ reason: "space" }
		);
		return "skipped_space";
	}

	private async nothingChanged(
		serverId: string,
		backups: readonly Backup[]
	): Promise<boolean> {
		const [previous] = readyAutoBackups(backups);
		if (!previous) {
			return false;
		}
		const live = this.deps.bus.getPlayers(serverId);
		if (live?.supported && live.online > 0) {
			return false;
		}
		const changedSince = this.deps.changedSince ?? changedSinceInDb;
		return !(await changedSince(serverId, new Date(previous.createdAt)));
	}

	private async backUp(
		serverId: string,
		deadline: number,
		line: (text: string) => void,
		signal: AbortSignal
	): Promise<SleepBackupOutcome> {
		const { hub } = this.deps;
		const before = await this.list(serverId, deadline);
		if (await this.nothingChanged(serverId, before)) {
			line(
				"Backup before sleep skipped: nobody played and nothing changed since the last automatic backup."
			);
			return "fresh";
		}
		const [lastReady] = before
			.filter((entry) => entry.status === "ready")
			.sort((a, b) => b.createdAt - a.createdAt);
		const status = await hub.call(
			serverId,
			"status.get",
			{},
			{ timeoutMs: this.timeout(deadline) }
		);
		const full = diskTooFull(status.stats, lastReady?.sizeBytes ?? 0);
		if (full) {
			return await this.skippedForSpace(serverId, line, full);
		}
		const toFree = autoBackupsToFree(before);
		if (toFree === null) {
			return await this.skippedForSpace(
				serverId,
				line,
				"all backup slots are in use"
			);
		}
		await this.remove(serverId, toFree, deadline);
		const name = sleepBackupName(this.now());
		let backup: Backup;
		try {
			backup = await this.create(serverId, name, deadline, signal);
		} catch (error) {
			if (
				error instanceof RpcError &&
				(error.code === "disk_full" || error.code === "too_large")
			) {
				return await this.skippedForSpace(
					serverId,
					line,
					"there is not enough free disk space"
				);
			}
			throw error;
		}
		if (backup.status !== "ready") {
			line(
				`Backup before sleep failed${backup.error ? `: ${backup.error}` : ""}; going to sleep.`
			);
			return "failed";
		}
		const rotated = autoBackupsToRotate(await this.list(serverId, deadline));
		await this.remove(serverId, rotated, deadline);
		const size = `${Math.round(backup.sizeBytes / 1024 / 1024)} MiB`;
		line(
			`Backup before sleep "${name}" ready (${size})${rotated.length > 0 ? `; removed ${rotated.length} older automatic backup${rotated.length === 1 ? "" : "s"}` : ""}.`
		);
		await this.activity(
			serverId,
			SLEEP_BACKUP_MADE_TYPE,
			`Automatic backup before sleep made: "${name}" (${size})`,
			{
				backupId: backup.id,
				removed: rotated.length,
				sizeBytes: backup.sizeBytes,
			}
		);
		return "made";
	}

	/** Create the backup and wait until it is ready or failed, or the deadline. */
	private async create(
		serverId: string,
		name: string,
		deadline: number,
		signal: AbortSignal
	): Promise<Backup> {
		const { bus, hub } = this.deps;
		const seen = new Map<string, Backup>();
		let wake: (() => void) | null = null;
		const unsubscribe = bus.subscribe(serverId, (message) => {
			if (message.type === "backup") {
				seen.set(message.backup.id, message.backup);
				wake?.();
			}
		});
		try {
			const created = await hub.call(
				serverId,
				"backup.create",
				{ name, scheduleId: AUTO_SLEEP_BACKUP_SCHEDULE_ID },
				{ timeoutMs: this.timeout(deadline) }
			);
			let current = seen.get(created.id) ?? created;
			while (current.status === "creating") {
				if (signal.aborted) {
					throw new OutOfTime();
				}
				const left = this.timeout(deadline);
				await new Promise<void>((resolve) => {
					const timer = setTimeout(
						resolve,
						Math.min(this.deps.pollMs ?? POLL_MS, left)
					);
					wake = () => {
						clearTimeout(timer);
						resolve();
					};
				});
				wake = null;
				const fromEvent = seen.get(created.id);
				if (fromEvent) {
					current = fromEvent;
					continue;
				}
				if (!hub.isConnected(serverId)) {
					throw new Error("the agent disconnected");
				}
				const listed = await this.list(serverId, deadline);
				current = listed.find((b) => b.id === created.id) ?? current;
			}
			return current;
		} finally {
			unsubscribe();
		}
	}
}
