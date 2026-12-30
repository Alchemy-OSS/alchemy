import type { LongTaskStarted } from "@alchemy/shared/long-tasks";
import type { Context, Handler } from "hono";

import {
	dropServerTask,
	finishServerTask,
	type RunningServerTask,
	type ServerTaskInput,
	startServerTask,
	type TaskAnswer,
} from "../services/server-tasks";
import type { AppEnv } from "../types";
import { ANSWER_WITHIN_MS, answerWithin } from "./answer-within";
import { currentClientCapabilities } from "./client-capabilities";
import { errorBody, toApiHttpError } from "./errors";
import { createLogger, errorMessage } from "./logger";

const log = createLogger("long-task");

/**
 * Longer than this, the proxy in front of the API has already answered an
 * older client with an error of its own.
 */
const EDGE_LIMIT_MS = 90_000;

/** The part of a Hono context that holds the task of a request. */
export interface TaskContext {
	get: (key: "serverTask") => RunningServerTask | null | undefined;
	set: (key: "serverTask", task: RunningServerTask | null) => void;
}

/**
 * In a `longTask` route, once the caller may do it and right before the work
 * starts: refuses work that already runs (409 `task_running`) and lets the
 * caller follow it.
 */
export async function beginTask(
	c: unknown,
	input: ServerTaskInput
): Promise<void> {
	(c as TaskContext).set("serverTask", await startServerTask(input));
}

function failedAnswer(error: unknown): TaskAnswer {
	const http = toApiHttpError(error);
	if (http.code === "internal") {
		log.error("a long task failed", { error: errorMessage(error) });
	}
	return {
		body: JSON.stringify(errorBody(http.code, http.message, http.details)),
		error: http.message,
		status: http.status,
	};
}

/** The answer of work that outlived its request. */
async function lateAnswer(run: Promise<Response>): Promise<TaskAnswer> {
	try {
		const response = await run;
		return {
			body: await response.text(),
			error: response.ok ? null : `status ${response.status}`,
			status: response.status,
		};
	} catch (error) {
		return failedAnswer(error);
	}
}

/**
 * A route whose work can take minutes. Work that ends within `answerMs`
 * answers as any route. After that a client that knows `long-tasks` gets
 * `202` with the task and follows it, and the work goes on. Other clients
 * keep waiting for the answer itself, as they always did.
 */
export function longTask(
	handler: Handler<AppEnv, "/:id">,
	answerMs = ANSWER_WITHIN_MS
): Handler<AppEnv> {
	return async (c: Context<AppEnv>, next) => {
		const tasks = c as unknown as TaskContext;
		const canFollow = currentClientCapabilities().has("long-tasks");
		const run = Promise.resolve(
			handler(c as Context<AppEnv, "/:id">, next)
		) as Promise<Response>;
		try {
			let response: Response | undefined;
			while (!response) {
				// biome-ignore lint/performance/noAwaitInLoops: the same work, asked again
				response = await (canFollow ? answerWithin(run, answerMs) : run);
				const task = tasks.get("serverTask");
				if (!response && task) {
					lateAnswer(run).then((answer) => finishServerTask(task, answer));
					const body: LongTaskStarted = {
						longTask: { id: task.id, serverId: task.serverId },
					};
					return c.json(body, 202);
				}
			}
			const task = tasks.get("serverTask");
			if (task) {
				await dropServerTask(task);
			}
			return response;
		} catch (error) {
			const task = tasks.get("serverTask");
			if (task && Date.now() - task.startedAt > EDGE_LIMIT_MS) {
				await finishServerTask(task, failedAnswer(error));
			} else if (task) {
				await dropServerTask(task);
			}
			throw error;
		}
	};
}
