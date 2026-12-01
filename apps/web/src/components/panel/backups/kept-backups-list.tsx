"use client";

import type { BackupStorageDto } from "@alchemy/shared/backup-storage";
import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";
import { Badge } from "@alchemy/ui/components/badge";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { backupStorageKey } from "@/lib/panel/backup-storage";
import { backupStorageApi } from "@/lib/panel/backup-storage-api";
import { sortBackups } from "@/lib/panel/backups";
import { formatAgo, formatBytes } from "@/lib/panel/format";
import { panelKeys } from "@/lib/panel/queries";

import { usePanel } from "../panel-context";

function KeptRow({
	backup,
	canEdit,
	kept,
	onKeep,
	pending,
	removedNext,
}: {
	backup: BackupRecordDto;
	canEdit: boolean;
	kept: boolean;
	onKeep: (backup: BackupRecordDto, keep: boolean) => void;
	pending: boolean;
	removedNext: boolean;
}) {
	const onChange = useCallback(
		(keep: boolean) => onKeep(backup, keep),
		[backup, onKeep]
	);
	return (
		<li className="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-1.5">
			<div className="min-w-0">
				<div className="truncate text-sm">{backup.name}</div>
				<div className="text-muted-foreground text-xs">
					{formatBytes(backup.sizeBytes)} · {formatAgo(backup.createdAt)}
				</div>
			</div>
			<div className="flex shrink-0 items-center gap-2">
				{removedNext ? (
					<Badge variant="outline">Removed after the next copy</Badge>
				) : null}
				<Switch
					aria-label={`Always keep ${backup.name}`}
					checked={kept}
					disabled={!canEdit || pending}
					onCheckedChange={onChange}
					size="sm"
				/>
			</div>
		</li>
	);
}

/**
 * The server's offsite copies with a "keep" switch each: a kept copy is
 * never removed by the retention rule. Copies the rule would remove after
 * the next copy are marked.
 */
export function KeptBackupsList({ dto }: { dto: BackupStorageDto }) {
	const { can, server } = usePanel();
	const queryClient = useQueryClient();
	// Same query as the backups list above (shared cache, no second request).
	const backups = useQuery({
		queryFn: () => api.backups.list(server.id),
		queryKey: panelKeys.backups(server.id),
	});
	const setKeep = useMutation({
		mutationFn: ({
			backup,
			keep,
		}: {
			backup: BackupRecordDto;
			keep: boolean;
		}) => backupStorageApi.keep(server.id, backup.id, keep),
		onError: (error) => toast.error(`Could not save: ${errorMessage(error)}`),
		onSuccess: (next) =>
			queryClient.setQueryData(backupStorageKey(server.id), next),
	});
	const onKeep = useCallback(
		(backup: BackupRecordDto, value: boolean) =>
			setKeep.mutate({ backup, keep: value }),
		[setKeep]
	);
	const copies = sortBackups(backups.data?.backups ?? []).filter(
		(backup) => backup.remote !== null
	);
	if (copies.length === 0) {
		return (
			<p className="text-muted-foreground text-sm">No offsite copies yet.</p>
		);
	}
	const kept = new Set(dto.keptBackupIds);
	const removedNext = new Set(dto.retentionWouldRemove);
	return (
		<ul className="grid gap-1">
			{copies.map((backup) => (
				<KeptRow
					backup={backup}
					canEdit={can("backups")}
					kept={kept.has(backup.id)}
					key={backup.id}
					onKeep={onKeep}
					pending={setKeep.isPending}
					removedNext={removedNext.has(backup.id)}
				/>
			))}
		</ul>
	);
}
