import type { UnpaidFinalBackup } from "@alchemy/db/models/game-server-billing";
import { renderUnpaidServerWarning } from "@alchemy/email/templates/unpaid-server-warning";
import {
	dueUnpaidWarning,
	UNPAID_GRACE_DAYS,
	unpaidDeletionAt,
	unpaidGraceOver,
	unpaidWarningText,
} from "@alchemy/shared/billing-grace";
import type { Backup } from "@alchemy/shared/protocol";

import { serverBrand } from "../lib/brand";
import { addressed, type EmailTransport, emailBrand } from "../lib/email";
import { createLogger, errorMessage } from "../lib/logger";
import type { ActivityInput } from "../services/activity";

const log = createLogger("billing.unpaid");

/** `context.reason` of the wake that makes the final backup possible. */
export const UNPAID_FINAL_BACKUP_REASON = "unpaid_final_backup";

/**
 * How long the final backup may take (wake, backup, offsite upload) before
 * the server is deleted without it, so a server whose VM never comes back
 * does not keep its Volume forever.
 */
export const FINAL_BACKUP_TIMEOUT_MS = 6 * 60 * 60_000;

/** Activity type of every step (the notifier sends it as `server.deletion_scheduled`). */
export const UNPAID_WARNING_ACTIVITY = "server.deletion_scheduled";
export const UNPAID_BACKUP_ACTIVITY = "billing.unpaid_final_backup";

/** Fields that start the grace clock of a suspension (`suspendPlanServer`). */
export function unpaidClockStart(now: Date): Record<string, unknown> {
	return {
		"billing.unpaidFinalBackup": null,
		"billing.unpaidHeldAt": null,
		"billing.unpaidKept": false,
		"billing.unpaidSince": now,
		"billing.unpaidWarnings": [],
	};
}

/** Fields that stop the clock once the server is paid again. */
export const UNPAID_CLOCK_CLEARED: Readonly<Record<string, unknown>> = {
	"billing.unpaidFinalBackup": null,
	"billing.unpaidHeldAt": null,
	"billing.unpaidKept": null,
	"billing.unpaidSince": null,
	"billing.unpaidWarnings": [],
};

/** What the grace sweep reads of a server. */
export interface UnpaidServer {
	billing: {
		unpaidFinalBackup?: UnpaidFinalBackup | null;
		unpaidSince?: Date | null;
		unpaidWarnings?: number[];
	};
	id: string;
	name: string;
	planId: string;
	trial?: { active?: boolean } | null;
	userId: string;
}

/** Storage of the grace sweep (Mongo in production, a fake in unit tests). */
export interface UnpaidGraceStore {
	/** Marks a failed final backup told once (false: already told or paid). */
	claimBackupFailure: (serverId: string, now: Date) => Promise<boolean>;
	/** Starts the final backup step once (false: already started or paid). */
	claimFinalBackup: (serverId: string, now: Date) => Promise<boolean>;
	/** Marks a warning day sent once (false: already sent or paid meanwhile). */
	claimWarning: (serverId: string, day: number) => Promise<boolean>;
	/** Whether the offsite copy of the backup is complete. */
	finalBackupUploaded: (serverId: string, backupId: string) => Promise<boolean>;
	/** Keeps the final backup after the server is deleted (until it expires). */
	keepFinalBackup: (serverId: string, backupId: string) => Promise<void>;
	/** Servers whose grace clock runs (suspended, not deleted, not paid). */
	listUnpaid: (now: Date) => Promise<UnpaidServer[]>;
	ownerEmail: (userId: string) => Promise<string | null>;
	/** Records a final backup id (only while the step is still the same one). */
	recordFinalBackupId: (serverId: string, backupId: string) => Promise<void>;
	/** The server again, or null when it was paid or deleted meanwhile. */
	stillUnpaid: (serverId: string) => Promise<UnpaidServer | null>;
}

export interface UnpaidGraceDeps {
	activity: (input: ActivityInput) => Promise<void>;
	/** `backup.create` on the server's agent. */
	createBackup: (serverId: string, name: string) => Promise<Backup>;
	/** The normal delete path (`requestServerDeletion`). */
	deleteServer: (serverId: string, message: string) => Promise<void>;
	email: Pick<EmailTransport, "send"> | null;
	isConnected: (serverId: string) => boolean;
	/** The newest ready backup when the agent has no room for another, else null. */
	newestBackupWhenFull: (serverId: string) => Promise<Backup | null>;
	/** Offsite retention of the server's plan; 0 = no final backup. */
	offsiteRetentionDays: (server: UnpaidServer) => number;
	/**
	 * #208: asks Polar once more; true when the server is paid after all and
	 * runs again. Throws when Polar does not answer: nothing is deleted then
	 * and the next sweep asks again.
	 */
	paidAfterAll: (serverId: string) => Promise<boolean>;
	/**
	 * #210: true when the owner could not pay for the server right now; it is
	 * held then, or its time starts again, and this sweep leaves it alone.
	 * Throws when Polar does not answer.
	 */
	paymentRefused: (serverId: string, now: Date) => Promise<boolean>;
	/** Records the agent backup and copies it offsite once it is ready. */
	recordBackup: (serverId: string, backup: Backup) => Promise<void>;
	store: UnpaidGraceStore;
	/** Queues a wake so an agent can make the backup. */
	wake: (serverId: string) => Promise<void>;
	webUrl: string;
}

/** What one sweep did. */
export interface UnpaidGraceResult {
	backups: number;
	deleted: number;
	warned: number;
}

/**
 * Money review #2: warn the owners of unpaid servers (day 0, 7 and 13),
 * and once the grace period is over make a final offsite backup when the
 * plan includes offsite backups, then delete the server through the normal
 * delete path so its Volume and Floating IP are freed. One step per server
 * and sweep; the maintenance loop runs it every 10 minutes.
 */
export async function runUnpaidGrace(
	deps: UnpaidGraceDeps,
	now = new Date()
): Promise<UnpaidGraceResult> {
	const result: UnpaidGraceResult = { backups: 0, deleted: 0, warned: 0 };
	for (const server of await deps.store.listUnpaid(now)) {
		try {
			await stepServer(deps, server, now, result);
		} catch (error) {
			log.error("unpaid grace step failed", {
				error: errorMessage(error),
				serverId: server.id,
			});
		}
	}
	return result;
}

async function stepServer(
	deps: UnpaidGraceDeps,
	server: UnpaidServer,
	now: Date,
	result: UnpaidGraceResult
): Promise<void> {
	const since = server.billing.unpaidSince;
	if (!since) {
		return;
	}
	if (!unpaidGraceOver(since, now)) {
		const day = dueUnpaidWarning(
			since,
			now,
			server.billing.unpaidWarnings ?? []
		);
		if (day === null || (await deps.paymentRefused(server.id, now))) {
			return;
		}
		if (await deps.store.claimWarning(server.id, day)) {
			await warn(deps, server, since, day);
			result.warned += 1;
		}
		return;
	}
	if (await deps.paidAfterAll(server.id)) {
		return;
	}
	if (
		!server.billing.unpaidFinalBackup &&
		(await deps.paymentRefused(server.id, now))
	) {
		return;
	}
	const retentionDays = deps.offsiteRetentionDays(server);
	if (retentionDays <= 0) {
		await deleteUnpaid(deps, server.id, "no final backup (not in the plan)");
		result.deleted += 1;
		return;
	}
	const step = await finalBackupStep(deps, server, now);
	if (step === "backup_started") {
		result.backups += 1;
	} else if (step === "deleted") {
		result.deleted += 1;
	}
}

type FinalBackupStep = "waiting" | "backup_started" | "deleted";

/**
 * The final backup, one step per sweep: queue a wake, ask the agent for a
 * backup once it is online (copied offsite when ready), then delete the
 * server once the offsite copy is complete, or without it after
 * {@link FINAL_BACKUP_TIMEOUT_MS}.
 */
async function finalBackupStep(
	deps: UnpaidGraceDeps,
	server: UnpaidServer,
	now: Date
): Promise<FinalBackupStep> {
	const final = server.billing.unpaidFinalBackup;
	if (!final) {
		if (await deps.store.claimFinalBackup(server.id, now)) {
			await deps.wake(server.id);
			await deps.activity({
				message:
					"The unpaid server is woken once to make a final backup before it is deleted",
				serverId: server.id,
				type: UNPAID_BACKUP_ACTIVITY,
			});
		}
		return "waiting";
	}
	const timedOut =
		now.getTime() - new Date(final.startedAt).getTime() >=
		FINAL_BACKUP_TIMEOUT_MS;
	if (final.backupId) {
		if (await deps.store.finalBackupUploaded(server.id, final.backupId)) {
			await deps.store.keepFinalBackup(server.id, final.backupId);
			await deleteUnpaid(deps, server.id, "after its final backup");
			return "deleted";
		}
	} else if (
		deps.isConnected(server.id) &&
		(await startFinalBackup(deps, server.id, now))
	) {
		return "backup_started";
	}
	if (!timedOut) {
		return "waiting";
	}
	await deps.activity({
		message:
			"The final backup could not be made in time; the server is deleted without it",
		metadata: { backupId: final.backupId },
		serverId: server.id,
		type: UNPAID_BACKUP_ACTIVITY,
	});
	await deleteUnpaid(deps, server.id, "without a final backup (it failed)");
	return "deleted";
}

/**
 * Asks the agent for the final backup and has it copied offsite. A failure
 * (#209) is told once and tried again by the next sweeps, until the time
 * limit. Returns whether there is a final backup now.
 */
async function startFinalBackup(
	deps: UnpaidGraceDeps,
	serverId: string,
	now: Date
): Promise<boolean> {
	let backup: Backup;
	try {
		backup = await createFinalBackup(deps, serverId);
	} catch (error) {
		const reason = errorMessage(error);
		log.warn("final backup failed", { error: reason, serverId });
		if (await deps.store.claimBackupFailure(serverId, now)) {
			await deps.activity({
				message: `The final backup could not be made yet and is tried again: ${reason}`,
				metadata: { reason },
				serverId,
				type: UNPAID_BACKUP_ACTIVITY,
			});
		}
		return false;
	}
	await deps.store.recordFinalBackupId(serverId, backup.id);
	await deps.recordBackup(serverId, backup);
	return true;
}

/**
 * A new backup, or the newest one of an agent that holds as many as it can:
 * no backup is ever deleted to make room for the final one.
 */
async function createFinalBackup(
	deps: UnpaidGraceDeps,
	serverId: string
): Promise<Backup> {
	try {
		return await deps.createBackup(serverId, "Final backup before deletion");
	} catch (error) {
		const newest = await deps.newestBackupWhenFull(serverId);
		if (!newest) {
			throw error;
		}
		await deps.activity({
			message:
				"The server has no room for another backup; its newest backup is used as the final one",
			metadata: { backupId: newest.id },
			serverId,
			type: UNPAID_BACKUP_ACTIVITY,
		});
		return newest;
	}
}

/** Delete through the normal path, unless it was paid or deleted meanwhile. */
async function deleteUnpaid(
	deps: UnpaidGraceDeps,
	serverId: string,
	detail: string
): Promise<void> {
	if (!(await deps.store.stillUnpaid(serverId))) {
		return;
	}
	await deps.deleteServer(
		serverId,
		`Server deleted: unpaid for ${UNPAID_GRACE_DAYS} days, ${detail}`
	);
}

async function warn(
	deps: UnpaidGraceDeps,
	server: UnpaidServer,
	since: Date,
	day: number
): Promise<void> {
	const deletionAt = unpaidDeletionAt(since);
	// The server's own page: suspended, it shows the payment button.
	const payUrl = `${deps.webUrl}/servers/${server.id}`;
	const { subject } = unpaidWarningText({
		backupRetentionDays: deps.offsiteRetentionDays(server),
		deletionAt,
		payUrl,
		serverName: server.name,
	});
	await deps.activity({
		message: subject,
		metadata: {
			deletionAt: deletionAt.toISOString(),
			reason: "unpaid",
			warningDay: day,
		},
		serverId: server.id,
		type: UNPAID_WARNING_ACTIVITY,
	});
	const to = await deps.store.ownerEmail(server.userId);
	if (!(deps.email && to)) {
		return;
	}
	const { email } = deps;
	await renderUnpaidServerWarning({
		backupRetentionDays: deps.offsiteRetentionDays(server),
		brand: emailBrand(serverBrand(), deps.webUrl),
		deletionAt,
		payUrl,
		serverName: server.name,
	})
		.then((rendered) => email.send(addressed(rendered, to)))
		.catch((error: unknown) =>
			log.warn("unpaid warning email failed", {
				error: errorMessage(error),
				serverId: server.id,
			})
		);
}
