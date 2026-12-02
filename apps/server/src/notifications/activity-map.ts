import {
	CRASH_WINDOW_MS,
	MAX_CRASH_RESTARTS,
} from "@alchemy/shared/crash-loop";
import { crashCauseSuffix } from "@alchemy/shared/crashes";
import type {
	NotificationEvent,
	NotificationSeverity,
} from "@alchemy/shared/notifications";
import { DISK_FULL_PERCENT } from "@alchemy/shared/protocol";

import type { ActivityInput } from "../services/activity";
import { UNRESPONSIVE_ACTIVITY } from "../services/unresponsive";

/**
 * Which activity entries become notifications (v3 F1) and with what data,
 * and the crash-loop count behind `server.crash_loop`. The notifier turns
 * the result into outbox entries and delivers them.
 */

/** `server.crash_loop`: this many crashes within the window (the agent then gives up). */
export const CRASH_LOOP_CRASHES = MAX_CRASH_RESTARTS + 1;
export const CRASH_LOOP_WINDOW_MS = CRASH_WINDOW_MS;

/** Job reasons that are internal re-applies, not a real wake / hibernation. */
const SILENT_JOB_REASONS = new Set([
	"auto_wake_changed",
	"plan_change",
	"waker_replaced",
]);

export interface ActivityNotification {
	data: Record<string, unknown>;
	event: NotificationEvent;
	message: string;
	severity?: NotificationSeverity;
}

export type ActivityEntry = ActivityInput & { createdAt: Date };

export function metadataOf(entry: ActivityEntry): Record<string, unknown> {
	return entry.metadata ?? {};
}

type ActivityMapper = (
	entry: ActivityEntry,
	metadata: Record<string, unknown>
) => ActivityNotification | null;

function jobNotification(
	event: "server.woke" | "server.hibernated",
	message: string
): ActivityMapper {
	return (_entry, metadata) => {
		const reason = typeof metadata.reason === "string" ? metadata.reason : "";
		return SILENT_JOB_REASONS.has(reason) ? null : { data: {}, event, message };
	};
}

function diskNotification(
	entry: ActivityEntry,
	metadata: Record<string, unknown>
): ActivityNotification | null {
	const level = typeof metadata.level === "number" ? metadata.level : null;
	const previousLevel =
		typeof metadata.previousLevel === "number" ? metadata.previousLevel : null;
	if (level !== null && previousLevel !== null && level < previousLevel) {
		// Usage is easing (e.g. 98% -> 95%); only rising levels alert.
		return null;
	}
	return {
		data: { level, usedPct: metadata.usedPct ?? null },
		event: "disk.low",
		message: entry.message,
		severity:
			level !== null && level >= DISK_FULL_PERCENT ? "critical" : "warning",
	};
}

/**
 * v7 P1: the crash incident behind a `power.crashed` entry: payload data
 * (`incidentId`, `signatures`) and the " (likely cause: …)" suffix.
 */
export function crashDetails(metadata: Record<string, unknown>): {
	data: Record<string, unknown>;
	suffix: string;
} {
	const signatures = Array.isArray(metadata.signatures)
		? metadata.signatures.filter((id): id is string => typeof id === "string")
		: [];
	const incidentId =
		typeof metadata.incidentId === "string" ? metadata.incidentId : null;
	return {
		data: incidentId ? { incidentId, signatures } : {},
		suffix: crashCauseSuffix(signatures),
	};
}

/** Activity type -> notification (v3 F1). */
const ACTIVITY_NOTIFICATIONS: Record<string, ActivityMapper> = {
	"backup.failed": (entry, metadata) =>
		// Backup space still full: the owner was told at the first refusal.
		metadata.repeat === true
			? null
			: {
					data: {
						backupId: metadata.backupId ?? null,
						// v4 F2: the offsite copy failed (the local backup may be fine).
						...(metadata.offsite === true ? { offsite: true } : {}),
					},
					event: "backup.failed",
					message: entry.message,
				},
	"billing.suspended": (entry, metadata) =>
		metadata.paymentFailed === true
			? {
					data: {},
					event: "billing.payment_failed",
					message: `${entry.message}. Update the payment method to bring the server back.`,
				}
			: null,
	"metrics.memory_high": (entry, metadata) => ({
		data: {
			minutesAbove: metadata.minutesAbove ?? null,
			suggestedPlanId: metadata.suggestedPlanId ?? null,
		},
		event: "metrics.memory_high",
		message: entry.message,
	}),
	"power.crashed": (entry, metadata) => {
		const crash = crashDetails(metadata);
		return {
			data: crash.data,
			event: "server.crashed",
			message: `${entry.message}${crash.suffix}`,
		};
	},
	// Hung server detection: notified like a crash (the message says what happened).
	"power.unresponsive": (entry, metadata) => ({
		data: {
			...crashDetails(metadata).data,
			outcome: metadata.outcome ?? null,
		},
		event: "server.crashed",
		message: entry.message,
	}),
	"provision.hibernate.succeeded": jobNotification(
		"server.hibernated",
		"The server is hibernating (scaled to zero)."
	),
	"provision.wake.succeeded": jobNotification(
		"server.woke",
		"The server woke up and is starting."
	),
	"schedule.disabled": (entry, metadata) => ({
		data: {
			reason: metadata.reason ?? null,
			scheduleId: metadata.scheduleId ?? null,
		},
		event: "schedule.failed",
		message: entry.message,
	}),
	"schedule.run": (entry, metadata) =>
		metadata.status === "failed"
			? {
					data: { scheduleId: metadata.scheduleId ?? null },
					event: "schedule.failed",
					message: entry.message,
				}
			: null,
	"schedules.disabled_on_revoke": (entry, metadata) => ({
		data: {
			reason: "creator_lost_permission",
			scheduleIds: Array.isArray(metadata.scheduleIds)
				? metadata.scheduleIds
				: [],
		},
		event: "schedule.failed",
		message: entry.message,
	}),
	"server.deletion_scheduled": (entry, metadata) => ({
		data: { deletionAt: metadata.deletionAt ?? null },
		event: "server.deletion_scheduled",
		message: entry.message,
	}),
	"server.disk_low": diskNotification,
	// v5 B3: the wake waits for Hetzner capacity (once per wake).
	"server.wake_failed_capacity": (entry, metadata) => ({
		data: { attempts: metadata.attempts ?? null },
		event: "server.wake_failed_capacity",
		message: entry.message,
		severity: "critical",
	}),
	"trial.hours_low": (entry, metadata) => ({
		data: { freeHoursRemaining: metadata.freeHoursRemaining ?? null },
		event: "trial.hours_low",
		message: entry.message,
		severity: metadata.freeHoursRemaining === 0 ? "critical" : "warning",
	}),
};

/**
 * Map an activity entry to a notification event (v3 F1), or null. Every
 * lifecycle path already writes activity, so this is the single place
 * that decides what is worth notifying.
 */
export function notificationForActivity(
	entry: ActivityEntry
): ActivityNotification | null {
	if (!Object.hasOwn(ACTIVITY_NOTIFICATIONS, entry.type)) {
		return null;
	}
	return ACTIVITY_NOTIFICATIONS[entry.type]?.(entry, metadataOf(entry)) ?? null;
}

/** Counts crashes per server; reports a crash loop once per window. */
export class CrashLoopDetector {
	private readonly crashes = new Map<string, number[]>();

	/** Record a crash; true when it completes a crash loop. */
	record(serverId: string, at: number): boolean {
		const recent = (this.crashes.get(serverId) ?? []).filter(
			(time) => at - time < CRASH_LOOP_WINDOW_MS
		);
		recent.push(at);
		if (recent.length >= CRASH_LOOP_CRASHES) {
			this.crashes.delete(serverId);
			return true;
		}
		this.crashes.set(serverId, recent);
		return false;
	}
}

/**
 * Whether a `server.crashed` notification counts toward `server.crash_loop`:
 * a game that stopped answering is reported as `server.crashed` too, but it
 * did not crash, and with the setting on "Tell me" nothing restarted it.
 */
export function countsTowardCrashLoop(
	entry: Pick<ActivityEntry, "type">,
	notification: Pick<ActivityNotification, "event">
): boolean {
	return (
		notification.event === "server.crashed" &&
		entry.type !== UNRESPONSIVE_ACTIVITY
	);
}

/** `server.crash_loop` after the crash that completed a loop. */
export function crashLoopNotification(
	entry: ActivityEntry
): ActivityNotification {
	const crash = crashDetails(metadataOf(entry));
	return {
		data: {
			...crash.data,
			crashes: CRASH_LOOP_CRASHES,
			windowMinutes: CRASH_LOOP_WINDOW_MS / 60_000,
		},
		event: "server.crash_loop",
		message: `The server crashed ${CRASH_LOOP_CRASHES} times within ${CRASH_LOOP_WINDOW_MS / 60_000} minutes and is no longer restarted automatically${crash.suffix}. Check the console, then start it again.`,
	};
}
