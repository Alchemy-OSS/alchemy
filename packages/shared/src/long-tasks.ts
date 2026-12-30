/**
 * Long tasks (#150): a request for work that can take minutes (extract an
 * archive, change the version after a safety backup) answers `202` with a
 * task once it has run for {@link ANSWER_WITHIN_MS} on the server, for
 * clients that send the `long-tasks` capability. The client then reads
 * `GET /api/servers/:id/tasks?task=<id>` until the task ends and shows the
 * answer the request would have had.
 *
 * Free of schemas on purpose: every page of the web app loads this file. The
 * schemas are in `./long-tasks-dto`.
 */

export type LongTaskStatus = "done" | "failed" | "running";

export interface LongTask {
	/** Only in the reading of `?task=`, for the person who started it. */
	answer?: { body: string; status: number };
	/** Why it failed, in one sentence. */
	error: string | null;
	finishedAt: string | null;
	id: string;
	startedAt: string;
	status: LongTaskStatus;
	/** What runs, for example `Extracting world.zip`. */
	title: string;
}

/** Body of the `202`: where to follow the work. */
export interface LongTaskStarted {
	longTask: { id: string; serverId: string };
}

/** How often a client asks whether the task has ended. */
export const LONG_TASK_POLL_MS = 3000;
/** Readings that may fail in a row (about three minutes) before giving up. */
const MAX_FAILED_READS = 60;
const LOST_TASK_TEXT =
	"Alchemy lost track of this. Check the activity log before you start it again.";

/** The task of a `202` answer, or null for any other answer. */
export function startedLongTask(
	status: number,
	body: unknown
): LongTaskStarted["longTask"] | null {
	if (status !== 202 || typeof body !== "object" || body === null) {
		return null;
	}
	const { longTask } = body as Partial<LongTaskStarted>;
	return typeof longTask?.id === "string" &&
		typeof longTask.serverId === "string"
		? longTask
		: null;
}

/** Path of the task list, `?task=` with the answer of one of them. */
export function longTasksPath(serverId: string, taskId?: string): string {
	const query = taskId ? `?task=${encodeURIComponent(taskId)}` : "";
	return `/servers/${encodeURIComponent(serverId)}/tasks${query}`;
}

function lostTask(message = LOST_TASK_TEXT): { body: string; status: number } {
	return {
		body: JSON.stringify({ error: { code: "task_lost", message } }),
		status: 500,
	};
}

interface FollowOptions {
	/** An error no later reading can fix (signed out, no access). */
	isFinal: (error: unknown) => boolean;
	pollMs?: number;
	/** One reading of the task list, with `?task=<id>`. */
	read: () => Promise<{ tasks: LongTask[] }>;
	signal?: AbortSignal | null;
	taskId: string;
}

function pause(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

/**
 * Wait for the end of a task: the status and body the request would have
 * answered with. A reading that fails is tried again, because the phone may
 * be offline for a moment while the work goes on.
 */
export async function followLongTask({
	isFinal,
	pollMs = LONG_TASK_POLL_MS,
	read,
	signal,
	taskId,
}: FollowOptions): Promise<{ body: string; status: number }> {
	let failed = 0;
	let lastError: unknown;
	while (failed < MAX_FAILED_READS) {
		// biome-ignore lint/performance/noAwaitInLoops: one reading after another
		await pause(pollMs);
		signal?.throwIfAborted();
		try {
			const { tasks } = await read();
			failed = 0;
			const task = tasks.find((entry) => entry.id === taskId);
			if (task?.status !== "running") {
				return task?.answer ?? lostTask(task?.error ?? undefined);
			}
		} catch (error) {
			if (isFinal(error)) {
				throw error;
			}
			failed += 1;
			lastError = error;
		}
	}
	throw lastError;
}
