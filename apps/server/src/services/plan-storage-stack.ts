import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerPlanStorage } from "@alchemy/db/models/game-server-plan-storage";
import {
	planStorageOwed,
	planStorageWaiting,
} from "@alchemy/shared/plan-storage";

import type { JobQueue } from "../provisioner/queue";
import type { PlanStorageStore } from "./plan-storage-store";
import type { ServerStore } from "./server-store";

/** Running VMs are hibernated, then woken with the larger disk. */
const RUNNING = new Set(["active", "installing", "unreachable", "error"]);
/** On their way up: they would run on storage that is not paid. */
const STARTING = new Set(["provisioning", "waking"]);
const ASLEEP = new Set(["hibernated", "hibernating"]);

/** Whether adding paid GB restarts a server in this status. */
export const growthRestarts = (status: string): boolean => RUNNING.has(status);

const PLAN_STORAGE_REASON = "plan_storage";

export interface PlanStorageStackDeps {
	now?: () => Date;
	queue: Pick<JobQueue, "enqueue" | "startsPaused">;
	records: Pick<PlanStorageStore, "patch">;
	store: Pick<ServerStore, "update">;
}

type StackServer = Pick<GameServerDoc, "_id" | "status" | "suspendedAt">;

const context = { reason: PLAN_STORAGE_REASON };

/**
 * Put paid GB on the disk: a running server hibernates and wakes with the
 * larger disk, any other one gets it at its next start. Safe to repeat. While
 * starts are paused nothing is stopped: it could not come back.
 */
export async function restartToGrow(
	deps: Pick<PlanStorageStackDeps, "queue" | "store">,
	server: StackServer
): Promise<boolean> {
	if (!RUNNING.has(server.status) || deps.queue.startsPaused) {
		return false;
	}
	const serverId = server._id.toString();
	await deps.store.update(serverId, {
		$set: { desiredState: "running", statusMessage: "Adding extra storage" },
	});
	await deps.queue.enqueue(serverId, "hibernate", { context });
	await deps.queue.enqueue(serverId, "wake", {
		context: { ...context, final: true },
	});
	return true;
}

/** Less is paid than the disk has: sleep, with the disk and files kept. */
async function stopUnpaid(
	deps: PlanStorageStackDeps,
	server: StackServer
): Promise<void> {
	if (!(RUNNING.has(server.status) || STARTING.has(server.status))) {
		return;
	}
	const serverId = server._id.toString();
	await deps.store.update(serverId, {
		$set: { desiredState: "hibernated", statusMessage: null },
	});
	await deps.queue.enqueue(serverId, "hibernate", { context });
	await deps.records.patch(serverId, {
		stoppedAt: deps.now?.() ?? new Date(),
	});
}

/** Paid again: wake the server if this payment is what stopped it. */
async function startPaid(
	deps: PlanStorageStackDeps,
	server: StackServer
): Promise<void> {
	const serverId = server._id.toString();
	if (
		ASLEEP.has(server.status) &&
		!server.suspendedAt &&
		!deps.queue.startsPaused
	) {
		await deps.store.update(serverId, {
			$set: { desiredState: "running", statusMessage: "Wake queued" },
		});
		await deps.queue.enqueue(serverId, "wake", { context });
	}
	await deps.records.patch(serverId, { stoppedAt: null });
}

/**
 * Bring the server in line with its extra storage after the record changed
 * from `before` to `after`. Repeating it for the same record changes
 * nothing more, except a stop or start that did not get through before.
 */
export async function settlePlanStorage(
	deps: PlanStorageStackDeps,
	server: StackServer,
	before: GameServerPlanStorage,
	after: GameServerPlanStorage
): Promise<void> {
	if (planStorageOwed(after)) {
		if (!after.stoppedAt) {
			await stopUnpaid(deps, server);
		}
		return;
	}
	if (after.stoppedAt) {
		await startPaid(deps, server);
		return;
	}
	if (planStorageWaiting(after) && after.gb > before.gb) {
		await restartToGrow(deps, server);
	}
}
