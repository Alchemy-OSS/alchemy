"use client";

import type { BackupStorageDto } from "@alchemy/shared/backup-storage";
import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";
import { Badge } from "@alchemy/ui/components/badge";
import { Switch } from "@alchemy/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useId } from "react";
import { toast } from "sonner";
import { Ago } from "@/components/ago-time";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { backupStorageKey } from "@/lib/panel/backup-storage";
import { backupStorageApi } from "@/lib/panel/backup-storage-api";
import { sortBackups } from "@/lib/panel/backups";
import { formatBytes } from "@/lib/panel/format";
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
	const switchId = useId();
	return (
		<li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg bg-card px-3 py-2.5">
			<div className="min-w-0 flex-1 basis-40">
				<div className="truncate font-medium text-[13px]">{backup.name}</div>
				<div className="text-muted-foreground text-xs">
					{formatBytes(backup.sizeBytes)} · <Ago at={backup.createdAt} />
				</div>
			</div>
			<div className="flex shrink-0 items-center gap-2">
				{removedNext ? (
					<Badge variant="secondary">Removed after the next copy</Badge>
				) : null}
				<label className="text-muted-foreground text-xs" htmlFor={switchId}>
					Always keep
				</label>
				<Switch
					aria-label={`Always keep ${backup.name}`}
					checked={kept}
					disabled={!canEdit || pending}
					id={switchId}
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
		// The usage line above already says that nothing is kept yet.
		return null;
	}
	const kept = new Set(dto.keptBackupIds);
	const removedNext = new Set(dto.retentionWouldRemove);
	return (
		<ul className="grid grid-cols-1 gap-2">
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
