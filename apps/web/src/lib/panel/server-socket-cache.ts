import type { GameServerDto, JobDetailDto } from "@alchemy/shared/api";
import type {
	BackupRecordDto,
	BackupsResponse,
} from "@alchemy/shared/backups-offsite";
import type { ServerAccess } from "@alchemy/shared/permissions";
import type { PlayersSnapshot } from "@alchemy/shared/players";
import type { Backup, PowerState } from "@alchemy/shared/protocol";
import type { ScheduleDto, SchedulesResponse } from "@alchemy/shared/schedules";
import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-keys";
import { mergeBackupRecord, mergeLocalBackup } from "./backups";
import {
	applyJobFrameToDetail,
	isTerminalJobStatus,
	type JobFrame,
	type JobListResponse,
	mergeJobFrame,
} from "./jobs";
import { panelKeys } from "./queries";
import { mergeSchedule } from "./schedule-steps";

/**
 * Keeps the panel's query cache in step with live socket frames, so pages
 * show the new state without a refetch. Where a frame cannot be merged the
 * query is refetched instead.
 */

/** Refetch the server itself (status, last crash, access). */
export function invalidateServer(queryClient: QueryClient, id: string): void {
	// A request already running (the socket opens alongside the first one)
	// answers that and is not restarted.
	queryClient.invalidateQueries(
		{ exact: true, queryKey: queryKeys.server(id) },
		{ cancelRefetch: false }
	);
}

function invalidateServerList(queryClient: QueryClient): void {
	queryClient.invalidateQueries({
		exact: true,
		queryKey: queryKeys.servers,
	});
}

/** Rewrite one server inside the cached dashboard list. */
function patchServerList(
	queryClient: QueryClient,
	serverId: string,
	patch: (server: GameServerDto) => GameServerDto
): void {
	queryClient.setQueryData<{ servers: GameServerDto[] }>(
		queryKeys.servers,
		(prev) =>
			prev
				? {
						servers: prev.servers.map((s) =>
							s.id === serverId ? patch(s) : s
						),
					}
				: prev
	);
}

/** A full server record arrived: store it and swap it into the list. */
export function cacheServer(
	queryClient: QueryClient,
	id: string,
	server: GameServerDto
): void {
	queryClient.setQueryData(queryKeys.server(id), server);
	patchServerList(queryClient, server.id, () => server);
}

/** Jobs, activity and crashes may have changed with a status transition. */
export function refetchAfterStatusChange(
	queryClient: QueryClient,
	id: string
): void {
	queryClient.invalidateQueries({ queryKey: panelKeys.jobs(id) });
	queryClient.invalidateQueries({ queryKey: panelKeys.activity(id) });
	queryClient.invalidateQueries({ queryKey: panelKeys.crashes(id) });
	invalidateServerList(queryClient);
}

export function cachePowerState(
	queryClient: QueryClient,
	id: string,
	state: PowerState
): void {
	queryClient.setQueryData<GameServerDto>(queryKeys.server(id), (prev) =>
		prev ? { ...prev, powerState: state } : prev
	);
	if (state === "crashed") {
		// v7 P1: a new incident (and `lastCrash`) follows the crash.
		invalidateServer(queryClient, id);
		queryClient.invalidateQueries({ queryKey: panelKeys.crashes(id) });
	}
}

export function cacheJobFrame(
	queryClient: QueryClient,
	id: string,
	frame: JobFrame
): void {
	let found = false;
	queryClient.setQueryData<JobListResponse>(panelKeys.jobs(id), (prev) => {
		if (!prev) {
			return prev;
		}
		const { found: matched, next } = mergeJobFrame(prev, frame);
		found = matched;
		return next;
	});
	// The expanded job's full log (v3 H7) gets the live tail too.
	queryClient.setQueryData<JobDetailDto>(
		panelKeys.jobDetail(id, frame.jobId),
		(prev) => (prev ? applyJobFrameToDetail(prev, frame) : prev)
	);
	if (isTerminalJobStatus(frame.status)) {
		// Refetch the canonical (flushed) log once the job is done.
		queryClient.invalidateQueries({
			exact: true,
			queryKey: panelKeys.jobDetail(id, frame.jobId),
		});
	}
	if (!found) {
		queryClient.invalidateQueries({ queryKey: panelKeys.jobs(id) });
	}
}

/** Merge into the cached backups list; true when the backup was in it. */
function mergeBackups(
	queryClient: QueryClient,
	id: string,
	merge: (prev: BackupsResponse | undefined) => {
		found: boolean;
		next: BackupsResponse | undefined;
	}
): boolean {
	let found = false;
	queryClient.setQueryData<BackupsResponse>(panelKeys.backups(id), (prev) => {
		const result = merge(prev);
		({ found } = result);
		return result.next;
	});
	return found;
}

function invalidateBackups(queryClient: QueryClient, id: string): void {
	queryClient.invalidateQueries({ queryKey: panelKeys.backups(id) });
}

export function cacheBackup(
	queryClient: QueryClient,
	id: string,
	backup: Backup
): void {
	const found = mergeBackups(queryClient, id, (prev) =>
		mergeLocalBackup(prev, backup)
	);
	if (!found) {
		invalidateBackups(queryClient, id);
	}
}

/** v4 F2 `backupRecord` frame: offsite progress, fetches and deletions. */
export function cacheBackupRecord(
	queryClient: QueryClient,
	id: string,
	record: BackupRecordDto,
	deleted: boolean
): void {
	const found = mergeBackups(queryClient, id, (prev) =>
		mergeBackupRecord(prev, record, deleted)
	);
	if (!(found || deleted)) {
		invalidateBackups(queryClient, id);
	}
}

export function cachePlayers(
	queryClient: QueryClient,
	id: string,
	players: PlayersSnapshot
): void {
	queryClient.setQueryData<PlayersSnapshot>(panelKeys.players(id), players);
}

export function cacheSchedule(
	queryClient: QueryClient,
	id: string,
	schedule: ScheduleDto
): void {
	queryClient.setQueryData<SchedulesResponse>(panelKeys.schedules(id), (prev) =>
		mergeSchedule(prev, schedule)
	);
}

/** The caller's role or permissions on this server changed. */
export function cacheAccess(
	queryClient: QueryClient,
	id: string,
	access: ServerAccess
): void {
	queryClient.setQueryData<GameServerDto>(queryKeys.server(id), (prev) =>
		prev ? { ...prev, access } : prev
	);
	patchServerList(queryClient, id, (s) => ({ ...s, access }));
}

/** The caller lost access: forget the server and refetch the list. */
export function dropServer(queryClient: QueryClient, id: string): void {
	queryClient.removeQueries({ queryKey: queryKeys.server(id) });
	invalidateServerList(queryClient);
}

/** A disk threshold frame also writes an activity entry. */
export function refetchActivity(queryClient: QueryClient, id: string): void {
	queryClient.invalidateQueries({ queryKey: panelKeys.activity(id) });
}
