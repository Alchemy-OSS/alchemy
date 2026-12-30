import { describe, expect, test } from "bun:test";

import {
	followLongTask,
	type LongTask,
	longTasksPath,
	startedLongTask,
} from "./long-tasks";

const TASK: LongTask = {
	error: null,
	finishedAt: null,
	id: "a".repeat(24),
	startedAt: "2026-12-30T00:00:00.000Z",
	status: "running",
	title: "Extracting world.zip",
};
const DONE: LongTask = {
	...TASK,
	answer: { body: '{"ok":true}', status: 200 },
	status: "done",
};

/** Follows a task whose readings are `readings`, one after another. */
function follow(
	readings: (LongTask[] | Error)[],
	isFinal: (error: unknown) => boolean = () => false
) {
	const left = [...readings];
	return followLongTask({
		isFinal,
		pollMs: 1,
		read: () => {
			const next = left.shift() ?? [];
			return next instanceof Error
				? Promise.reject(next)
				: Promise.resolve({ tasks: next });
		},
		taskId: TASK.id,
	});
}

describe("long tasks", () => {
	test("only a 202 with a task is followed", () => {
		const longTask = { id: TASK.id, serverId: "s1" };
		expect(startedLongTask(202, { longTask })).toEqual(longTask);
		expect(startedLongTask(200, { longTask })).toBeNull();
		expect(startedLongTask(202, { ok: true })).toBeNull();
		expect(startedLongTask(202, null)).toBeNull();
	});

	test("the path names the task", () => {
		expect(longTasksPath("s1")).toBe("/servers/s1/tasks");
		expect(longTasksPath("s1", TASK.id)).toBe(
			`/servers/s1/tasks?task=${TASK.id}`
		);
	});

	test("waits for the end, through a reading that fails", async () => {
		expect(await follow([[TASK], new Error("offline"), [TASK], [DONE]])).toEqual(
			{ body: '{"ok":true}', status: 200 }
		);
	});

	test("an error no later reading can fix ends it", async () => {
		await expect(
			follow([[TASK], new Error("signed out")], () => true)
		).rejects.toThrow("signed out");
	});

	test("a task that is gone, or has no answer, says so", async () => {
		const gone = await follow([[]]);
		expect(gone.status).toBe(500);
		expect(JSON.parse(gone.body).error.code).toBe("task_lost");
		const interrupted = await follow([
			[{ ...TASK, error: "Alchemy restarted", status: "failed" }],
		]);
		expect(JSON.parse(interrupted.body).error.message).toBe(
			"Alchemy restarted"
		);
	});
});
