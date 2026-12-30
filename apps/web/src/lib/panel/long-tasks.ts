import { type LongTask, longTasksPath } from "@alchemy/shared/long-tasks";

import { request } from "@/lib/api-request";
import { queryKeys } from "@/lib/query-keys";

/** Long jobs of a server that run or just ended (#150). */
export const longTasksQuery = (id: string) => ({
	queryFn: () => request<{ tasks: LongTask[] }>("GET", longTasksPath(id)),
	queryKey: [...queryKeys.server(id), "tasks"] as const,
});

export const runningTasks = (tasks: readonly LongTask[] | undefined) =>
	(tasks ?? []).filter((task) => task.status === "running");

/** The tasks that ran in the reading before and have ended in this one. */
export function endedTasks(
	before: ReadonlySet<string>,
	tasks: readonly LongTask[]
): LongTask[] {
	return tasks.filter(
		(task) => before.has(task.id) && task.status !== "running"
	);
}
