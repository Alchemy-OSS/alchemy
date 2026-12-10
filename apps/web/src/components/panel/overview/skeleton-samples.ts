import type { MetricsResponse } from "@alchemy/shared/metrics";

import type { JobListItem } from "@/lib/panel/jobs";

// Sample data for the Overview tab's loading skeletons. Skullet lays the real
// cards out from it, unseen, to get the skeleton's shape. It is only ever
// passed as a `sample` prop: never shown, never a fallback, never an empty
// state.

/**
 * Deployments, newest one succeeded: the timeline then shows the one line
 * summary most servers have.
 */
export const SAMPLE_JOBS: JobListItem[] = [
	{
		action: "wake",
		attempts: 1,
		createdAt: "2026-01-02T08:00:00.000Z",
		finishedAt: "2026-01-02T08:01:10.000Z",
		id: "sample-job-1",
		serverId: "sample-server",
		startedAt: "2026-01-02T08:00:05.000Z",
		status: "succeeded",
	},
	{
		action: "hibernate",
		attempts: 1,
		createdAt: "2026-01-01T23:00:00.000Z",
		finishedAt: "2026-01-01T23:02:00.000Z",
		id: "sample-job-2",
		serverId: "sample-server",
		startedAt: "2026-01-01T23:00:05.000Z",
		status: "succeeded",
	},
];

/** A metrics answer with the four chart frames and no points in them. */
export const SAMPLE_METRICS: MetricsResponse = {
	bucketSeconds: 60,
	from: "2026-01-01T11:00:00.000Z",
	insights: { hibernateSchedule: null, upgrade: null },
	limits: { diskTotalBytes: null, memoryLimitBytes: 4_294_967_296, vcpu: 2 },
	range: "1h",
	sampleCount: 60,
	series: { cpu: [], memory: [], netRx: [], netTx: [], players: [] },
	to: "2026-01-01T12:00:00.000Z",
};
