import { z } from "zod";

import type { Plan, PlanId } from "./plans";

// ---------------------------------------------------------------------------
// Free sleeping tier (v4 F10)
// ---------------------------------------------------------------------------

/**
 * The free trial is not a separate plan id (older clients parse `planId`
 * strictly): a trial server runs on {@link TRIAL.planId} (the cheapest
 * shared-vCPU type) with `GameServerDto.trial` set and billing mode
 * "free". Each user gets {@link TRIAL.freeHours} running hours in total
 * (`User.freeHoursRemaining`, decremented by the usage metering loop per
 * running minute; hibernated time is free). At 0 the server is hibernated,
 * wakes are refused (`WakeResponse.reason: "trial_exhausted"`, the waker
 * shows {@link TRIAL.exhaustedMessage}) until the owner upgrades it with
 * `POST /api/servers/:id/plan` (which ends the trial and starts billing).
 *
 * Creating a trial server needs a verified email, at most
 * {@link TRIAL.maxServersPerUser} live trial servers, and a Turnstile token
 * when Turnstile is configured. Trial servers auto-hibernate after
 * {@link TRIAL.idleMinutes} idle minutes (not user-adjustable), have no
 * offsite backups, SFTP or extra ports, and are deleted after
 * {@link TRIAL.inactiveDeleteDays} days without a running minute (owner
 * warned {@link TRIAL.deletionWarningDays} days before by email and the
 * `server.deletion_scheduled` notification).
 *
 * v5: 12 free hours, deleted after 7 unused days (warned 2 days before).
 * Trial servers never get a Floating IP (`staticIp: false`, the stack runs
 * with `GS_STABLE_IP=false`, so the connect address may change on wake)
 * and never auto-wake (`autoWake: false`; PATCH `autoWake` and `staticIp`
 * are refused). Upgrading with `POST /api/servers/:id/plan` lifts both.
 */
export const TRIAL = {
	/** v5: trial servers never wake on connect. */
	autoWake: false,
	backupSlots: 0,
	deletionWarningDays: 2,
	exhaustedMessage: "Free hours used up - upgrade in the panel to wake",
	freeHours: 12,
	games: ["minecraft-java", "minecraft-bedrock"],
	idleMinutes: 10,
	inactiveDeleteDays: 7,
	maxServersPerUser: 1,
	metricsRetentionDays: 1,
	planId: "spark",
	/** v5: trial servers never get a Floating IP (`GS_STABLE_IP=false`). */
	staticIp: false,
} as const satisfies {
	autoWake: boolean;
	backupSlots: number;
	deletionWarningDays: number;
	exhaustedMessage: string;
	freeHours: number;
	games: readonly string[];
	idleMinutes: number;
	inactiveDeleteDays: number;
	maxServersPerUser: number;
	metricsRetentionDays: number;
	planId: PlanId;
	staticIp: boolean;
};

/** Notify trial owners when their remaining free hours drop below this. */
export const TRIAL_LOW_HOURS_THRESHOLD = 2;

/** Whether a game can be deployed as a trial. */
export function trialSupportsGame(gameId: string): boolean {
	return (TRIAL.games as readonly string[]).includes(gameId);
}

/** Per-server limits derived from the plan, with trial overrides. */
export interface ServerLimits {
	backupRetentionDays: number;
	backupSlots: number;
	/** Auto-hibernate is forced on with this idle time (trial); null = user setting. */
	forcedIdleMinutes: number | null;
	maxExtraPorts: number;
	metricsRetentionDays: number;
	sftp: boolean;
	/** v5 B2: the Static IP add-on (and with it auto-wake) can be enabled. */
	staticIpAllowed: boolean;
}

/** Extra ports allowed on paid plans (see `@alchemy/shared/ports`). */
const PAID_MAX_EXTRA_PORTS = 5;

export function serverLimits(plan: Plan, trial: boolean): ServerLimits {
	if (trial) {
		return {
			backupRetentionDays: 0,
			backupSlots: TRIAL.backupSlots,
			forcedIdleMinutes: TRIAL.idleMinutes,
			maxExtraPorts: 0,
			metricsRetentionDays: TRIAL.metricsRetentionDays,
			sftp: false,
			staticIpAllowed: TRIAL.staticIp,
		};
	}
	return {
		backupRetentionDays: plan.backupRetentionDays,
		backupSlots: plan.backupSlots,
		forcedIdleMinutes: null,
		maxExtraPorts: PAID_MAX_EXTRA_PORTS,
		metricsRetentionDays: plan.metricsRetentionDays,
		sftp: true,
		staticIpAllowed: true,
	};
}

export const TrialStatusDtoSchema = z.object({
	/** The user may create a trial server now. */
	eligible: z.boolean(),
	freeHoursRemaining: z.number().min(0),
	freeHoursTotal: z.number().int(),
	/** Why not eligible. */
	reason: z
		.enum([
			"email_unverified",
			"already_has_trial",
			"hours_exhausted",
			"disabled",
			/** The (canonical) email already started a trial on another account. */
			"email_used",
			/** The network (IPv4 address / IPv6 /64) used up its trials. */
			"network_limit",
		])
		.nullable(),
	/** The user's live trial server, if any. */
	serverId: z.string().nullable(),
});
export type TrialStatusDto = z.infer<typeof TrialStatusDtoSchema>;
