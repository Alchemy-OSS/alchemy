import { createHash } from "node:crypto";
import { newObjectId, toObjectId } from "@alchemy/db/ids";
import {
	ServerTask,
	type ServerTaskFields,
} from "@alchemy/db/models/server-task.model";
import type { LongTask } from "@alchemy/shared/long-tasks";
import type mongoose from "mongoose";

import { conflict } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { logActivity } from "./activity";

/**
 * Long jobs that a request started (#150). `startServerTask` refuses work
 * that already runs; `../lib/long-task` answers the request and follows the
 * rest.
 */

const log = createLogger("server-tasks");

const HEARTBEAT_MS = 30_000;
/** Without a heartbeat for this long the API that ran it is gone. */
const STALE_MS = 2 * 60_000;
const KEEP_MS = 24 * 3_600_000;
/** How long a finished task stays in the list. */
const RECENT_MS = 15 * 60_000;
const MAX_LISTED = 20;
const TEXT_MAX_CHARS = 500;
const DUPLICATE_KEY = 11_000;

export const INTERRUPTED_TEXT =
	"Alchemy restarted while this ran. Check the result before you start it again.";

export interface ServerTaskInput {
	/** Work with the same key runs once at a time (see `changeKey`, `workKey`). */
	key: string;
	serverId: string;
	title: string;
	userId: string;
}

export interface RunningServerTask extends ServerTaskInput {
	heartbeat: ReturnType<typeof setInterval>;
	id: string;
	startedAt: number;
}

export interface TaskAnswer {
	body: string;
	/** The failure in one sentence, null when the work succeeded. */
	error: string | null;
	status: number;
}

/** Version, world and modpack changes: one at a time per server. */
export const changeKey = (serverId: string) => `change:${serverId}`;

/** The same work (`parts`) of a server: once at a time. */
export const workKey = (serverId: string, ...parts: string[]) =>
	`work:${serverId}:${createHash("sha256").update(JSON.stringify(parts)).digest("hex")}`;

const isDuplicate = (error: unknown) =>
	(error as { code?: unknown } | null)?.code === DUPLICATE_KEY;

/** Ends a task whose API is gone, so its work can be started again. */
async function endInterrupted(filter: {
	key?: string;
	serverId?: string;
}): Promise<void> {
	const now = Date.now();
	await ServerTask.updateMany(
		{
			...filter,
			heartbeatAt: { $lt: new Date(now - STALE_MS) },
			status: "running",
		},
		{
			$set: {
				error: INTERRUPTED_TEXT,
				finishedAt: new Date(now),
				status: "failed",
			},
		}
	).exec();
}

async function create(input: ServerTaskInput, id: mongoose.Types.ObjectId) {
	const now = new Date();
	await ServerTask.create({
		...input,
		_id: id,
		expiresAt: new Date(now.getTime() + KEEP_MS),
		heartbeatAt: now,
		startedAt: now,
	});
}

/**
 * Note that long work begins. Throws 409 `task_running` while work with the
 * same key runs. Null when the database cannot take the note: the work goes
 * on, only without being followed.
 */
export async function startServerTask(
	input: ServerTaskInput
): Promise<RunningServerTask | null> {
	const task = { ...input, title: input.title.slice(0, TEXT_MAX_CHARS) };
	const id = newObjectId();
	try {
		await create(task, id).catch(async (error) => {
			if (!isDuplicate(error)) {
				throw error;
			}
			await endInterrupted({ key: task.key });
			await create(task, id);
		});
	} catch (error) {
		if (isDuplicate(error)) {
			const other = await ServerTask.findOne(
				{ key: task.key, status: "running" },
				{ title: 1 }
			)
				.lean()
				.exec();
			throw conflict(
				`Still running: ${other?.title ?? task.title}. Wait until it ends.`,
				"task_running"
			);
		}
		log.warn("could not note a long task", {
			error: errorMessage(error),
			serverId: task.serverId,
		});
		return null;
	}
	const heartbeat = setInterval(() => {
		ServerTask.updateOne({ _id: id }, { $set: { heartbeatAt: new Date() } })
			.exec()
			.catch((error) =>
				log.warn("heartbeat of a long task failed", {
					error: errorMessage(error),
					serverId: task.serverId,
				})
			);
	}, HEARTBEAT_MS);
	heartbeat.unref?.();
	return { ...task, heartbeat, id: id.toString(), startedAt: Date.now() };
}

/** The work ended while its request still waited: nobody has to follow it. */
export async function dropServerTask(task: RunningServerTask): Promise<void> {
	clearInterval(task.heartbeat);
	await ServerTask.deleteOne({ _id: toObjectId(task.id) })
		.exec()
		.catch((error) =>
			log.warn("could not drop a long task", {
				error: errorMessage(error),
				serverId: task.serverId,
			})
		);
}

/**
 * Keep how the work ended for whoever follows it; a failure is also in the
 * activity log. Never throws: no request waits for this any more.
 */
export async function finishServerTask(
	task: RunningServerTask,
	{ body, error, status }: TaskAnswer
): Promise<void> {
	clearInterval(task.heartbeat);
	try {
		await ServerTask.updateOne(
			{ _id: toObjectId(task.id) },
			{
				$set: {
					answerBody: body,
					answerStatus: status,
					error: error?.slice(0, TEXT_MAX_CHARS) ?? null,
					finishedAt: new Date(),
					status: error === null ? "done" : "failed",
				},
			}
		).exec();
		if (error !== null) {
			await logActivity({
				message: `${task.title} failed: ${error.slice(0, TEXT_MAX_CHARS)}`,
				serverId: task.serverId,
				type: "task.failed",
				userId: task.userId,
			});
		}
	} catch (noteError) {
		log.warn("could not note the end of a long task", {
			error: errorMessage(noteError),
			serverId: task.serverId,
		});
	}
}

type TaskLean = ServerTaskFields & { _id: mongoose.Types.ObjectId };

function toDto(task: TaskLean, withAnswer: boolean): LongTask {
	return {
		...(withAnswer && task.answerBody !== null && task.answerStatus !== null
			? { answer: { body: task.answerBody, status: task.answerStatus } }
			: {}),
		error: task.error,
		finishedAt: task.finishedAt?.toISOString() ?? null,
		id: task._id.toString(),
		startedAt: task.startedAt.toISOString(),
		status: task.status,
		title: task.title,
	};
}

/**
 * What runs on the server and what ended in the last minutes, newest first.
 * `taskId` adds that task's answer when `userId` started it.
 */
export async function listServerTasks(
	serverId: string,
	{ taskId, userId }: { taskId?: string; userId: string }
): Promise<LongTask[]> {
	await endInterrupted({ serverId });
	const tasks = await ServerTask.find({
		$or: [
			{ status: "running" },
			{ finishedAt: { $gte: new Date(Date.now() - RECENT_MS) } },
			...(taskId ? [{ _id: toObjectId(taskId) }] : []),
		],
		serverId,
	})
		.sort({ startedAt: -1 })
		.limit(MAX_LISTED)
		.lean<TaskLean[]>()
		.exec();
	return tasks.map((task) =>
		toDto(task, task._id.toString() === taskId && task.userId === userId)
	);
}
