import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { createLogger, errorMessage } from "../lib/logger";
import type { JobQueue } from "./queue";

const log = createLogger("provisioner");

/** Longer than any request takes between queueing a server and its job. */
export const MISSING_DEPLOY_AFTER_MS = 2 * 60_000;
/** Servers looked at per sweep; the next sweep takes the rest. */
const SWEEP_LIMIT = 50;

/**
 * #213: a paid server becomes "queued" first and gets its deploy job right
 * after. When the API stops or the database blips in between, nothing else
 * makes that job: the server stays on "Setting up your server" for good.
 * This gives every such server its one deploy job; how many got one.
 *
 * A Flex server is left out: it is queued before its first hour is paid,
 * so a record without a job may be one nobody paid for.
 */
export async function queueMissingDeploys(
	queue: Pick<JobQueue, "enqueue">,
	now = Date.now()
): Promise<number> {
	const waiting = await GameServer.find({
		adopted: null,
		"billing.flex": null,
		desiredState: "running",
		status: "queued",
		suspendedAt: null,
		updatedAt: { $lt: new Date(now - MISSING_DEPLOY_AFTER_MS) },
	})
		.sort({ updatedAt: 1 })
		.select("_id")
		.lean()
		.exec();
	if (waiting.length === 0) {
		return 0;
	}
	const withJob = await ProvisionJob.distinct("serverId", {
		serverId: { $in: waiting.map((server) => server._id) },
	}).exec();
	const known = new Set(withJob.map(String));
	const missing = waiting
		.map((server) => server._id.toString())
		.filter((id) => !known.has(id))
		.slice(0, SWEEP_LIMIT);
	let queued = 0;
	for (const serverId of missing) {
		try {
			await queue.enqueue(serverId, "deploy");
			queued += 1;
			log.warn("queued the missing deploy of a server", { serverId });
		} catch (error) {
			log.error("missing deploy not queued", {
				error: errorMessage(error),
				serverId,
			});
		}
	}
	return queued;
}

/** The worker's sweep: abandoned jobs run again, missing deploys are made. */
export async function sweepJobs(
	queue: Pick<JobQueue, "enqueue" | "recoverStale">,
	worker: { hostPrefix: string; staleMs: number; workerId: string }
): Promise<void> {
	const recovered = await queue.recoverStale(
		worker.hostPrefix,
		worker.workerId,
		worker.staleMs
	);
	if (recovered > 0) {
		log.warn("requeued abandoned provision jobs", { count: recovered });
	}
	await queueMissingDeploys(queue);
}
