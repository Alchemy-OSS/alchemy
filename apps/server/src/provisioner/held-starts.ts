import type { BillingMode } from "@alchemy/shared/billing-mode";
import { STARTS_PAUSED_MESSAGE } from "@alchemy/shared/starts-paused";

import { startRefusal } from "../billing/unpaid-plan";
import { outsideBilling } from "../lib/adopted";
import type { StartsSwitch } from "../lib/starts-paused";
import { networkRedeployMayStart } from "../services/network";
import type { ServerStore } from "../services/server-store";
import { JobQueue } from "./queue";

/**
 * The job queue of an API process, carrying the pause switch for starts.
 * While paused the queue holds start jobs; a server whose start job is
 * queued then (a paid create, a paid suspension, a paid plan upgrade) gets
 * the pause text as its status message in place of the usual "queued" text,
 * so its owner sees why it does not start. A network redeploy claimed then
 * is dropped when the stored server says it could bring the VM up
 * (`networkRedeployMayStart`; a server that is gone counts as not).
 * Complimentary (and adopted) servers' jobs are never held
 * (`startsSwitchFor`); an adopted server has no jobs at all.
 *
 * On a platform that bills, the queue also refuses to start a server nobody
 * pays for (`startRefusal`), whatever queued the job.
 */
export function createJobQueue(
	config: StartsSwitch & { billingMode?: BillingMode },
	store: Pick<ServerStore, "findById" | "update">
): JobQueue {
	return new JobQueue({
		networkJobMayStart: async (serverId) => {
			const server = await store.findById(serverId);
			return server !== null && networkRedeployMayStart(server);
		},
		onStartHeld: (serverId) =>
			store.update(serverId, {
				$set: { statusMessage: STARTS_PAUSED_MESSAGE },
			}),
		pauseExempt: async (serverId) =>
			outsideBilling(await store.findById(serverId)),
		startRefusal: async (serverId) =>
			startRefusal(
				await store.findById(serverId),
				config.billingMode ?? "disabled"
			),
		startsPaused: config.startsPaused,
	});
}
