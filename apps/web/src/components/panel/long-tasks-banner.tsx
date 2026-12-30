"use client";

import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@alchemy/ui/components/alert";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { isFollowedTask, onFollowedTask } from "@/lib/followed-tasks";
import { formatRelativeTime } from "@/lib/format";
import {
	endedTasks,
	longTasksQuery,
	runningTasks,
} from "@/lib/panel/long-tasks";
import { queryKeys } from "@/lib/query-keys";

import { usePanel } from "./panel-context";

/** The panel's own first requests go before this one. */
const FIRST_READ_MS = 2000;
const POLL_MS = 5000;

/**
 * Work that goes on without its request (#150), such as an extraction: shown
 * on every tab and after a refresh. Its end is told to whoever did not start
 * it on this page.
 */
export function LongTasksBanner() {
	const { server } = usePanel();
	const { id } = server;
	const queryClient = useQueryClient();
	const [ready, setReady] = useState(false);
	const { data } = useQuery({
		...longTasksQuery(id),
		enabled: ready,
		refetchInterval: (query) =>
			runningTasks(query.state.data?.tasks).length > 0 ? POLL_MS : false,
	});
	const tasks = data?.tasks;
	const ranBefore = useRef<ReadonlySet<string>>(new Set());

	useEffect(() => {
		const timer = setTimeout(() => setReady(true), FIRST_READ_MS);
		const stop = onFollowedTask(() => {
			queryClient.invalidateQueries({ queryKey: longTasksQuery(id).queryKey });
		});
		return () => {
			clearTimeout(timer);
			stop();
		};
	}, [id, queryClient]);

	useEffect(() => {
		if (!tasks) {
			return;
		}
		const ended = endedTasks(ranBefore.current, tasks);
		ranBefore.current = new Set(runningTasks(tasks).map((task) => task.id));
		for (const task of ended) {
			if (isFollowedTask(task.id)) {
				continue;
			}
			if (task.status === "failed") {
				toast.error(`${task.title} failed: ${task.error ?? "unknown error"}`);
			} else {
				toast.success(`${task.title}: done`);
			}
		}
		if (ended.length > 0) {
			queryClient.invalidateQueries({ queryKey: queryKeys.server(id) });
		}
	}, [id, queryClient, tasks]);

	const running = runningTasks(tasks);
	if (running.length === 0) {
		return null;
	}
	return (
		<Alert role="status">
			<Loader2 className="animate-spin" />
			<AlertTitle>Working on your server</AlertTitle>
			<AlertDescription>
				<ul className="min-w-0 space-y-0.5">
					{running.map((task) => (
						<li className="break-words" key={task.id}>
							{task.title} (started {formatRelativeTime(task.startedAt)})
						</li>
					))}
				</ul>
				<p>You can close this page. The work goes on.</p>
			</AlertDescription>
		</Alert>
	);
}
