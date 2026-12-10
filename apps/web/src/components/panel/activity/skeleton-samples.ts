import type { CrashIncidentDto } from "@alchemy/shared/crashes";

import type { DayGroup } from "@/lib/panel/activity-pro";
import type { ActivityEntry } from "@/lib/panel/queries";

// Sample data for the Activity tab's loading skeletons. Skullet lays the real
// list out from it, unseen, to get the skeleton's shape. It is only ever
// passed as a `sample` prop: never shown, never a fallback, never an empty
// state.

const SAMPLE_TIME = "2026-01-01T12:00:00.000Z";

/** Activity entries under one day heading. */
export const SAMPLE_ACTIVITY_GROUPS: DayGroup<ActivityEntry>[] = [
	{
		entries: [
			{
				actor: { email: null, id: "sample-user-1", name: "Sample member" },
				createdAt: SAMPLE_TIME,
				id: "sample-activity-1",
				message: "Server started",
				type: "server.power.start",
			},
			{
				actor: null,
				createdAt: SAMPLE_TIME,
				id: "sample-activity-2",
				message: "Backup created: Scheduled 2026-01-01 04-00",
				type: "backup.created",
			},
			{
				actor: { email: null, id: "sample-user-1", name: "Sample member" },
				createdAt: SAMPLE_TIME,
				id: "sample-activity-3",
				message: "Edited server.properties",
				type: "file.write",
			},
			{
				actor: null,
				createdAt: SAMPLE_TIME,
				id: "sample-activity-4",
				message: "Server went to sleep after 30 idle minutes",
				type: "server.hibernate",
			},
		],
		label: "Today",
	},
];

/**
 * One crash incident: most servers have none, so the skeleton stays close
 * to the one line they end up with.
 */
export const SAMPLE_CRASHES: CrashIncidentDto[] = [
	{
		at: SAMPLE_TIME,
		consoleTail: [],
		crashReport: null,
		crashReportPath: null,
		id: "sample-crash-1",
		lastAt: SAMPLE_TIME,
		occurrences: 1,
		serverId: "sample-server",
		signatures: [
			{
				advice:
					"Remove or update the mod named in the crash, then start again.",
				id: "sample-signature-1",
				title: "A mod failed to load",
			},
		],
		state: "crashed",
	},
];
