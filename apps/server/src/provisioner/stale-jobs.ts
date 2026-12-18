import {
	FAILED_JOB_RETENTION_MS,
	ProvisionJob,
} from "@alchemy/db/models/provision-job.model";

/**
 * #64: a job of this host's other process is abandoned once its heartbeat
 * (every 30 s) has been missing this long.
 */
export const HOST_STALE_MS = 2 * 60_000;

/** See `JobQueue.recoverStale`. */
export async function recoverStaleJobs(
	hostPrefix: string | null,
	currentWorkerId: string,
	staleMs: number,
	hostStaleMs: number
): Promise<number> {
	const now = Date.now();
	const abandoned = {
		$or: [
			...(hostPrefix
				? [
						{
							lockedAt: { $lt: new Date(now - hostStaleMs) },
							lockedBy: { $regex: `^${escapeRegex(hostPrefix)}` },
						},
					]
				: []),
			{ lockedAt: { $lt: new Date(now - staleMs) } },
		],
		lockedBy: { $ne: currentWorkerId },
		status: "running" as const,
	};
	const finishedAt = new Date(now);
	const failed = await ProvisionJob.updateMany(
		{ ...abandoned, $expr: { $gte: ["$attempts", "$maxAttempts"] } },
		{
			$set: {
				error: "The worker running this job stopped on every attempt",
				errorClass: "internal",
				failedExpiresAt: new Date(now + FAILED_JOB_RETENTION_MS),
				finishedAt,
				lockedAt: null,
				lockedBy: null,
				status: "failed",
			},
		}
	).exec();
	const result = await ProvisionJob.updateMany(abandoned, {
		$set: {
			lockedAt: null,
			lockedBy: null,
			runAfter: new Date(now),
			status: "queued",
		},
	}).exec();
	return result.modifiedCount + failed.modifiedCount;
}

function escapeRegex(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}
