import type { ProvisionJobDoc } from "@alchemy/db/models/provision-job.model";
import { idleHibernateAtMinutes } from "@alchemy/shared/plans";

import { idleClockOf } from "../flex/ledger";
import { createLogger, errorMessage } from "../lib/logger";
import { IDLE_HIBERNATE_REASON } from "../provisioner/queue";
import type { ServerBus } from "../realtime/bus";
import { type ActivityInput, logActivity } from "./activity";
import type { ServerStore } from "./server-store";
import {
	type SleepBackupDeps,
	type SleepBackupServer,
	type SleepBackupService,
	unchangedSinceAutoBackup,
} from "./sleep-backup";
import {
	autoBackupsToFree,
	diskTooFull,
	lastReadyBackup,
	SLEEP_BACKUP_MAX_LEAD_MS,
	sleepBackupLeadMs,
} from "./sleep-backup-plan";

/**
 * When an idle server goes to sleep by itself: just before its billed hour
 * ends, and earlier when its backup before sleep needs longer than that
 * (#124). A player who joins during that backup calls the sleep off.
 */

const log = createLogger("idle-sleep");

const MINUTE_MS = 60_000;
/** The agent's backup list; without an answer the usual timing applies. */
const LIST_TIMEOUT_MS = 10_000;

/** Activity type of an idle sleep called off because a player joined. */
export const IDLE_SLEEP_CANCELED_TYPE = "server.auto_hibernate_canceled";

/**
 * v5 H3: whether an idle server may hibernate now: `leadMinutes` (default 5)
 * before the end of the first hour of `clockStart` that its idle timeout
 * leaves room in (`idleHibernateAtMinutes`). Without a clock (pre-v5 VMs) at
 * once.
 */
export function idleHibernateDue(
	clockStart: Date | null | undefined,
	idleSeconds: number,
	idleMinutes: number,
	now = Date.now(),
	leadMinutes?: number
): boolean {
	if (!clockStart) {
		return true;
	}
	const minutes = (now - new Date(clockStart).getTime()) / MINUTE_MS;
	const expiredAt = minutes - (idleSeconds - idleMinutes * 60) / 60;
	return minutes >= idleHibernateAtMinutes(Math.max(0, expiredAt), leadMinutes);
}

export interface IdleSleepDeps {
	bus: Pick<ServerBus, "getPlayers" | "getStats">;
	/** Default: the metrics and the activity log (tests inject an answer). */
	changedSince?: SleepBackupDeps["changedSince"];
	hub: SleepBackupDeps["hub"];
}

/**
 * Size of the backup a sleep would make now: the last ready backup, else
 * what is on the disk. 0 when the sleep makes none.
 */
async function expectedBackupBytes(
	deps: IdleSleepDeps,
	serverId: string
): Promise<number> {
	const { bus, hub } = deps;
	if (
		!(hub.isConnected(serverId) && hub.hasFeature?.(serverId, "disk-events"))
	) {
		return 0;
	}
	const { backups } = await hub.call(
		serverId,
		"backup.list",
		{},
		{ timeoutMs: LIST_TIMEOUT_MS }
	);
	const stats = bus.getStats(serverId);
	const lastBytes = lastReadyBackup(backups)?.sizeBytes ?? 0;
	if (
		autoBackupsToFree(backups) === null ||
		diskTooFull(stats, lastBytes) ||
		(await unchangedSinceAutoBackup(deps, serverId, backups))
	) {
		return 0;
	}
	return lastBytes || (stats?.diskUsedBytes ?? 0);
}

/**
 * Whether a server idle for `idleSeconds` (at least `idleMinutes`) goes to
 * sleep now. The agent is only asked for its backups in the minutes in which
 * a large backup would make a difference.
 */
export async function idleSleepDue(
	deps: IdleSleepDeps,
	server: SleepBackupServer,
	idleSeconds: number,
	idleMinutes: number,
	now = Date.now()
): Promise<boolean> {
	const due = (leadMs?: number) =>
		idleHibernateDue(
			idleClockOf(server),
			idleSeconds,
			idleMinutes,
			now,
			leadMs === undefined ? undefined : leadMs / MINUTE_MS
		);
	if (due()) {
		return true;
	}
	if (server.autoBackupOnSleep === false || !due(SLEEP_BACKUP_MAX_LEAD_MS)) {
		return false;
	}
	const serverId = server._id.toString();
	try {
		return due(sleepBackupLeadMs(await expectedBackupBytes(deps, serverId)));
	} catch (error) {
		log.warn("could not plan the backup before sleep", {
			error: errorMessage(error),
			serverId,
		});
		return false;
	}
}

export interface BackUpBeforeSleepDeps {
	bus: Pick<ServerBus, "getStats">;
	hub: Pick<SleepBackupDeps["hub"], "isConnected">;
	/** Default `logActivity` (tests inject a recorder). */
	logActivity?: (entry: ActivityInput) => Promise<void>;
	sleepBackup?: Pick<SleepBackupService, "run"> | null;
	store: Pick<ServerStore, "update">;
}

/**
 * The backup before a sleep. True when the sleep is called off: the server
 * fell asleep by itself and somebody joined while the backup ran. The player
 * count is the one the agent's idle time comes from.
 */
export async function backUpBeforeSleep(
	deps: BackUpBeforeSleepDeps,
	job: Pick<ProvisionJobDoc, "context">,
	server: SleepBackupServer,
	jobLog: { line: (text: string) => void },
	signal: AbortSignal
): Promise<boolean> {
	if (!deps.sleepBackup) {
		return false;
	}
	try {
		await deps.sleepBackup.run(server, (text) => jobLog.line(text), signal);
	} catch (error) {
		jobLog.line(
			`Backup before sleep failed (${errorMessage(error)}); going to sleep.`
		);
	}
	const serverId = server._id.toString();
	const online = deps.bus.getStats(serverId)?.players?.online ?? 0;
	if (
		online === 0 ||
		signal.aborted ||
		job.context?.reason !== IDLE_HIBERNATE_REASON ||
		!deps.hub.isConnected(serverId)
	) {
		return false;
	}
	const awake = await deps.store.update(
		serverId,
		{
			$set: {
				agentTokenHashNext: null,
				desiredState: "running",
				status: "active",
				statusMessage: null,
			},
		},
		// A server suspended or deleted meanwhile still goes down.
		{ desiredState: "hibernated", suspendedAt: null }
	);
	if (!awake) {
		return false;
	}
	jobLog.line("Somebody joined during the backup: the server stays awake.");
	try {
		await (deps.logActivity ?? logActivity)({
			message: "Stayed awake: somebody joined before the server went to sleep",
			serverId,
			type: IDLE_SLEEP_CANCELED_TYPE,
		});
	} catch (error) {
		log.warn("could not write activity", {
			error: errorMessage(error),
			serverId,
		});
	}
	return true;
}
