import { STARTS_PAUSED_MESSAGE } from "@alchemy/shared/starts-paused";

import type { StartsSwitch } from "../lib/starts-paused";
import type { ServerStore } from "../services/server-store";
import { JobQueue } from "./queue";

/**
 * The job queue of an API process, carrying the pause switch for starts.
 * While paused the queue holds start jobs; a server whose start job is
 * queued then (a paid create, a paid suspension, a paid plan upgrade) gets
 * the pause text as its status message in place of the usual "queued" text,
 * so its owner sees why it does not start.
 */
export function createJobQueue(
	config: StartsSwitch,
	store: Pick<ServerStore, "update">
): JobQueue {
	return new JobQueue({
		onStartHeld: (serverId) =>
			store.update(serverId, {
				$set: { statusMessage: STARTS_PAUSED_MESSAGE },
			}),
		startsPaused: config.startsPaused,
	});
}
