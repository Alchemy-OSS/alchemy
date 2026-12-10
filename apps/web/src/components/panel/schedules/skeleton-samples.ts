import type { ScheduleDto } from "@alchemy/shared/schedules";

// Sample data for the Schedules tab's loading skeleton. Skullet lays the real
// rows out from it, unseen, to get the skeleton's shape. It is only ever
// passed as a `sample` prop: never shown, never a fallback, never an empty
// state.

/** Two everyday schedules: a nightly restart that ran, a backup not yet run. */
export const SAMPLE_SCHEDULES: ScheduleDto[] = [
	{
		createdAt: "2026-01-01T12:00:00.000Z",
		cron: "0 4 * * *",
		enabled: true,
		id: "sample-schedule-1",
		lastRun: {
			finishedAt: "2026-01-02T04:00:20.000Z",
			log: "",
			startedAt: "2026-01-02T04:00:00.000Z",
			status: "succeeded",
			trigger: "schedule",
		},
		name: "Nightly restart",
		nextRunAt: "2026-01-03T04:00:00.000Z",
		onlyWhenEmpty: false,
		serverId: "sample-server",
		steps: [{ action: "restart", type: "power" }],
		timezone: "UTC",
		updatedAt: "2026-01-01T12:00:00.000Z",
	},
	{
		createdAt: "2026-01-01T12:05:00.000Z",
		cron: "0 */6 * * *",
		enabled: true,
		id: "sample-schedule-2",
		lastRun: null,
		name: "Backup every 6 hours",
		nextRunAt: "2026-01-02T18:00:00.000Z",
		onlyWhenEmpty: false,
		serverId: "sample-server",
		steps: [{ nameTemplate: "Scheduled {date} {time}", type: "backup" }],
		timezone: "UTC",
		updatedAt: "2026-01-01T12:05:00.000Z",
	},
];
