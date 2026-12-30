import { GameServer } from "@alchemy/db/models/game-server.model";
import { renderPlanRetired } from "@alchemy/email/templates/plan-retired";
import type { ServerStatus } from "@alchemy/shared/api";
import {
	isRetiredPlan,
	PLAN_LIST,
	PLANS,
	type PlanId,
} from "@alchemy/shared/plans";

import { runLegacyStaticIp } from "../addons/static-ip-legacy";
import { legacyStaticIpDeps } from "../addons/static-ip-legacy-store";
import { drainPendingRevokes } from "../billing/revoke-outbox";
import { settleOwnershipTransfers } from "../billing/transfer-settlement";
import { runUnpaidGrace } from "../billing/unpaid-grace";
import { unpaidGraceDeps } from "../billing/unpaid-grace-store";
import { stopUnpaidServers } from "../billing/unpaid-plan";
import { staleUsageAlert, staleUsageDeps } from "../billing/usage-stale";
import { serverBrand } from "../lib/brand";
import { addressed, emailBrand } from "../lib/email";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { finishAccountCleanups } from "./account-access";
import { sweepActivityOriginsDaily } from "./account-audit";
import { purgeDueAccountDeletions } from "./account-deletion";
import { logActivity } from "./activity";
import { sendOpsEvent } from "./platform-watchdog";
import { announceStaffSignIn } from "./staff-notice";
import { retryPendingTrialUpgrades } from "./trial-upgrade";
import {
	deleteStaleUnverifiedAccounts,
	verificationRequired,
} from "./unverified-accounts";
import { findUsers } from "./users";
import { purgeNotifiedWaitlist } from "./waitlist";

const log = createLogger("maintenance");

/** v5 platform chores run this often. */
export const MAINTENANCE_INTERVAL_MS = 10 * 60_000;
/** Retired-plan notices sent per run. */
const NOTICE_BATCH = 50;
/** Statuses whose owners are told about a retired plan. */
const NOTICE_SKIP: ServerStatus[] = ["pending_payment", "deleting", "deleted"];

export const RETIRED_PLAN_IDS: readonly PlanId[] = PLAN_LIST.filter(
	isRetiredPlan
).map((plan) => plan.id);

/**
 * v5 B1: tell owners of servers on a retired plan (Large Dedicated, Extra Large Dedicated) once
 * that it is no longer sold and that the move to its successor is free
 * (the larger Volume is kept). Email plus an activity entry; returns the
 * number of servers notified.
 */
export async function sendRetiredPlanNotices(
	deps: Pick<AppDeps, "config" | "email">,
	now = new Date()
): Promise<number> {
	const servers = await GameServer.find({
		adopted: null,
		planId: { $in: [...RETIRED_PLAN_IDS] },
		retiredPlanNoticeAt: null,
		status: { $nin: NOTICE_SKIP },
	})
		.limit(NOTICE_BATCH)
		.exec();
	if (servers.length === 0) {
		return 0;
	}
	const owners = await findUsers(servers.map((server) => server.userId));
	let sent = 0;
	for (const server of servers) {
		const plan = PLANS[server.planId];
		const successor = plan.successorPlanId
			? PLANS[plan.successorPlanId]
			: undefined;
		const serverId = server._id.toString();
		const message = successor
			? `The ${plan.name} plan is no longer offered to new servers. Your server keeps running on it; moving it to ${successor.name} is free and keeps its data volume.`
			: `The ${plan.name} plan is no longer offered to new servers. Your server keeps running on it.`;
		const owner = owners.get(server.userId);
		if (deps.email && owner?.email) {
			const { email } = deps;
			const to = owner.email;
			await renderPlanRetired({
				brand: emailBrand(serverBrand(), deps.config.publicWebUrl),
				planName: plan.name,
				serverName: server.name,
				settingsUrl: `${deps.config.publicWebUrl}/servers/${serverId}/settings`,
				successorPlanName: successor?.name ?? null,
			})
				.then((rendered) => email.send(addressed(rendered, to)))
				.catch(() => false);
		}
		await logActivity({
			message,
			metadata: {
				planId: plan.id,
				successorPlanId: successor?.id ?? null,
			},
			serverId,
			type: "server.plan_retired",
		});
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { retiredPlanNoticeAt: now } }
		).exec();
		sent += 1;
	}
	return sent;
}

export type MaintenanceChore = [name: string, run: () => Promise<unknown>];

/**
 * v5 periodic chores: capacity alerts (B5), account purges and teardown
 * retries (H7), paid trial upgrades whose plan change has to be retried,
 * retired-plan notices (B1), waitlist retention and (v7 L14) the bus
 * cache sweep of idle servers. Each chore fails on its own (logged).
 * `chores` replaces the list (tests).
 */
export class MaintenanceLoop {
	private timer: ReturnType<typeof setInterval> | null = null;
	private running = false;
	private readonly chores: MaintenanceChore[];
	lastTickAt: Date | null = null;

	constructor(
		deps: Pick<
			AppDeps,
			| "apiKeys"
			| "billing"
			| "bus"
			| "capacity"
			| "config"
			| "email"
			| "fastDl"
			| "hub"
			| "offsite"
			| "queue"
			| "sftp"
			| "store"
		>,
		chores?: MaintenanceChore[]
	) {
		this.chores = chores ?? [
			// #35: servers from before billing was switched on wait for a payment.
			["servers without a paid plan", () => stopUnpaidServers(deps)],
			// Money review #2: warn about, back up and delete unpaid servers.
			["unpaid servers", () => runUnpaidGrace(unpaidGraceDeps(deps))],
			// Money review #4: usage still not reported after 3 days.
			["stale usage alert", staleUsageAlert(staleUsageDeps(deps))],
			// Money review #5: notice, then billing, of pre-v5 Floating IPs.
			[
				"static IP notices",
				() => {
					const legacy = legacyStaticIpDeps(deps);
					return legacy ? runLegacyStaticIp(legacy) : Promise.resolve(null);
				},
			],
			[
				"capacity alerts",
				() =>
					Object.keys(deps.config.hetznerLimits).length > 0
						? deps.capacity.checkAlerts()
						: Promise.resolve([]),
			],
			// #224: access that a request for deletion could not remove.
			["account access clean-up", () => finishAccountCleanups(deps)],
			["account purge", () => purgeDueAccountDeletions(deps)],
			// #119: starts the admins' three days and mails them, once.
			["admin sign-in notice", () => announceStaffSignIn(deps)],
			// #88: SFTP revokes stored while the agent was away (e.g. a standby).
			["deferred SFTP revokes", () => deps.sftp.flushDeferredRevokes()],
			// Unverified accounts that hold nothing go after 48 hours.
			[
				"unverified accounts",
				() =>
					verificationRequired(deps.email, deps.config.nodeEnv)
						? deleteStaleUnverifiedAccounts({ polar: deps.billing.polar })
						: Promise.resolve(0),
			],
			["paid trial upgrades", () => retryPendingTrialUpgrades(deps)],
			// The old owner's billing of a server handed over, when ending it failed.
			[
				"ownership transfer settlements",
				() => settleOwnershipTransfers(deps.billing.polar),
			],
			// #64: Polar revokes that failed (deleted servers), with backoff.
			[
				"pending revokes",
				() =>
					drainPendingRevokes({
						alert: (event) =>
							sendOpsEvent(
								{
									config: deps.config,
									emailOperators: (subject, text) =>
										deps.capacity.emailOperators(subject, text),
								},
								event
							),
						polar: deps.billing.polar,
					}),
			],
			// Add-ons paid with credits: the monthly charge, then removal when unpaid.
			[
				"add-on credits renewal",
				() => deps.offsite.storage?.renewCredits() ?? Promise.resolve([]),
			],
			["retired plan notices", () => sendRetiredPlanNotices(deps)],
			["waitlist retention", () => purgeNotifiedWaitlist()],
			// v6 L8: IPs and user agents of activity older than 90 days (daily).
			["activity IP retention", () => sweepActivityOriginsDaily()],
			// #81: queues the copies (and removals) of FastDL; they run on their own.
			["FastDL", () => deps.fastDl?.tick() ?? Promise.resolve(0)],
			// v7 L14: caches of servers nobody watched for 30 minutes.
			["bus idle sweep", () => Promise.resolve(deps.bus.sweepIdle())],
		];
	}

	get intervalMs(): number {
		return MAINTENANCE_INTERVAL_MS;
	}

	start(): void {
		if (this.timer) {
			return;
		}
		this.timer = setInterval(() => {
			this.tick().catch(() => undefined);
		}, MAINTENANCE_INTERVAL_MS);
		this.timer.unref?.();
		this.tick().catch(() => undefined);
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	async tick(): Promise<void> {
		if (this.running) {
			return;
		}
		this.running = true;
		try {
			for (const [name, run] of this.chores) {
				try {
					await run();
				} catch (error) {
					log.error("maintenance chore failed", {
						chore: name,
						error: errorMessage(error),
					});
				}
			}
			this.lastTickAt = new Date();
		} finally {
			this.running = false;
		}
	}
}
