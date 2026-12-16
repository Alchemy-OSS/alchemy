"use client";

import type {
	BackupRecordDto,
	BackupsResponse,
	DeleteBackupScope,
} from "@alchemy/shared/backups-offsite";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { mergeBackupRecord, removeBackupLocally } from "@/lib/panel/backups";
import { bulkDeleteResultText } from "@/lib/panel/backups-pro";
import { panelKeys } from "@/lib/panel/queries";

/** Restore, delete (one or many) and offsite copy of one server's backups. */
export function useBackupMutations(serverId: string) {
	const queryClient = useQueryClient();
	const key = panelKeys.backups(serverId);

	const restore = useMutation({
		mutationFn: (backup: BackupRecordDto) =>
			api.backups.restore(serverId, backup.id),
		onError: (error) => toast.error(`Restore failed: ${errorMessage(error)}`),
		onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
		onSuccess: (_data, backup) =>
			toast.success(
				backup.location === "remote"
					? `Downloading "${backup.name}", then restoring. The server will restart.`
					: `Restoring "${backup.name}". The server will restart.`
			),
	});
	const remove = useMutation({
		mutationFn: ({
			backup,
			scope,
		}: {
			backup: BackupRecordDto;
			scope: DeleteBackupScope;
		}) =>
			api.backups.delete(
				serverId,
				backup.id,
				backup.location === "local" ? undefined : scope
			),
		onError: (error) => toast.error(`Delete failed: ${errorMessage(error)}`),
		onSuccess: (_data, { backup, scope }) => {
			queryClient.setQueryData<BackupsResponse>(key, (prev) =>
				removeBackupLocally(prev, backup.id, scope)
			);
			toast.success(`Deleted "${backup.name}"`);
		},
	});
	// One at a time: each local delete is a call to the server's agent.
	const bulkRemove = useMutation({
		mutationFn: async (targets: BackupRecordDto[]) => {
			let deleted = 0;
			let failed = 0;
			for (const backup of targets) {
				try {
					// biome-ignore lint/performance/noAwaitInLoops: deletes run one at a time so the agent is not flooded
					await api.backups.delete(
						serverId,
						backup.id,
						backup.location === "local" ? undefined : "all"
					);
					queryClient.setQueryData<BackupsResponse>(key, (prev) =>
						removeBackupLocally(prev, backup.id, "all")
					);
					deleted += 1;
				} catch {
					failed += 1;
				}
			}
			return { deleted, failed };
		},
		onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
		onSuccess: ({ deleted, failed }) => {
			const text = bulkDeleteResultText(deleted, failed);
			if (failed > 0) {
				toast.error(text);
			} else {
				toast.success(text);
			}
		},
	});
	const copyOffsite = useMutation({
		mutationFn: (backup: BackupRecordDto) =>
			api.backups.offsite(serverId, backup.id),
		onError: (error) =>
			toast.error(`Could not copy offsite: ${errorMessage(error)}`),
		onSuccess: (record) => {
			queryClient.setQueryData<BackupsResponse>(
				key,
				(prev) => mergeBackupRecord(prev, record).next
			);
			toast.success(`Copying "${record.name}" offsite`);
		},
	});
	return { bulkRemove, copyOffsite, remove, restore };
}
