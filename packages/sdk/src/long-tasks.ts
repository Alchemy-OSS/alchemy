import { ApiError, TimeoutError } from "./errors";
import { sleep } from "./sleep";

/**
 * Long work (extract an archive, change the version, install a modpack): a
 * client that sends the `long-tasks` capability gets a `202` with a task when
 * the work takes longer than a few seconds, and reads the task until it ends.
 * Without the capability the request itself would stay open, and a proxy in
 * between ends it before the work is done.
 */

/** Added to the capabilities of requests whose task the client follows. */
export const LONG_TASKS_CAPABILITY = "long-tasks";
export const TASKS_PATH = "/api/servers/{id}/tasks";

const FIRST_READ_MS = 1000;
/** The time between two reads grows to this. */
const READ_EVERY_MS = 3000;
/** Without one good read for this long, the client stops following. */
const LOST_CONTACT_MS = 180_000;
/** Answers no later read can change: no valid key, no access, no server. */
const FINAL_STATUSES = new Set([401, 403, 404]);

/** What the request would have answered had it waited. */
export interface TaskAnswer {
	body: string;
	status: number;
}

interface StartedTask {
	id: string;
	serverId: string;
}

interface TaskList {
	tasks?: {
		answer?: TaskAnswer;
		error?: string | null;
		id: string;
		status: string;
	}[];
}

/** The task of a `202` answer, or null for any other answer. */
export function startedTask(status: number, body: unknown): StartedTask | null {
	if (status !== 202 || typeof body !== "object" || body === null) {
		return null;
	}
	const { longTask } = body as { longTask?: Partial<StartedTask> };
	return typeof longTask?.id === "string" &&
		typeof longTask.serverId === "string"
		? { id: longTask.id, serverId: longTask.serverId }
		: null;
}

/** For a task that ended without an answer the API could keep. */
function lostAnswer(error?: string | null): TaskAnswer {
	const message =
		error ??
		"Alchemy lost track of this. Check the activity log before you start it again.";
	return {
		body: JSON.stringify({ error: { code: "task_lost", message } }),
		status: 500,
	};
}

/**
 * Wait for the end of a task. A read that fails is tried again, because the
 * work goes on while the connection is down.
 */
export async function followTask(input: {
	/** Names the request in an error, for example `POST /api/servers/{id}/...`. */
	label: string;
	read: () => Promise<unknown>;
	signal?: AbortSignal;
	taskId: string;
}): Promise<TaskAnswer> {
	let lastContact = Date.now();
	let wait = FIRST_READ_MS;
	for (;;) {
		await sleep(wait, input.signal);
		wait = Math.min(READ_EVERY_MS, wait + FIRST_READ_MS);
		try {
			const { tasks = [] } = (await input.read()) as TaskList;
			lastContact = Date.now();
			const task = tasks.find((entry) => entry.id === input.taskId);
			if (task?.status !== "running") {
				return task?.answer ?? lostAnswer(task?.error);
			}
		} catch (error) {
			const final =
				error instanceof ApiError && FINAL_STATUSES.has(error.status);
			if (final || input.signal?.aborted) {
				throw error;
			}
			if (Date.now() - lastContact > LOST_CONTACT_MS) {
				throw new TimeoutError(
					`${input.label} still ran when the connection to the API was lost`,
					{ cause: error }
				);
			}
		}
	}
}
