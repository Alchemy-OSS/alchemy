import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import type { JobQueue } from "../provisioner/queue";
import type { ServerStore } from "./server-store";

/** Running VMs are hibernated, then woken on the new server type. */
const RUNNING = new Set(["active", "installing", "unreachable", "error"]);

export const PLAN_ADDONS_REASON = "plan_addons";

/**
 * Apply a change of the extra memory to the stack: a running server
 * hibernates and wakes again on the new VM type (as a plan change does);
 * a hibernated one picks it up on its next wake. Returns whether a restart
 * was queued.
 */
export async function restartForPlanAddons(
	deps: {
		queue: Pick<JobQueue, "enqueue">;
		store: Pick<ServerStore, "update">;
	},
	server: Pick<GameServerDoc, "_id" | "status">
): Promise<boolean> {
	if (!RUNNING.has(server.status)) {
		return false;
	}
	const serverId = server._id.toString();
	const context = { reason: PLAN_ADDONS_REASON };
	await deps.store.update(serverId, {
		$set: {
			desiredState: "running",
			statusMessage: "Applying extra memory",
		},
	});
	await deps.queue.enqueue(serverId, "hibernate", { context });
	await deps.queue.enqueue(serverId, "wake", {
		context: { ...context, final: true },
	});
	return true;
}
