"use client";

import type {
	BackupRecordDto,
	BackupsResponse,
} from "@alchemy/shared/backups-offsite";
import { Badge } from "@alchemy/ui/components/badge";
import { Button } from "@alchemy/ui/components/button";
import { Checkbox } from "@alchemy/ui/components/checkbox";
import { TableCell, TableRow } from "@alchemy/ui/components/table";
import { CloudUpload, Download, History, Loader2, Trash2 } from "lucide-react";
import { useCallback } from "react";

import { Ago } from "@/components/ago-time";
import { api } from "@/lib/api";
import {
	backupActions,
	isBackupInFlight,
	LOCATION_LABELS,
} from "@/lib/panel/backups";
import { canDeleteBackup } from "@/lib/panel/backups-pro";
import { formatBytes } from "@/lib/panel/format";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

import { usePanel } from "../panel-context";
import type { BackupConfirm } from "./backup-confirm";

const STATUS_LABELS: Record<BackupRecordDto["status"], string> = {
	creating: "Creating",
	failed: "Failed",
	fetching: "Downloading",
	ready: "Ready",
	restoring: "Restoring",
	uploading: "Copying offsite",
};

function LocationBadge({ backup }: { backup: BackupRecordDto }) {
	const formatDateTime = useFormatDateTime();
	const expires = backup.remote?.expiresAt;
	return (
		<Badge
			title={
				expires
					? `Offsite copy kept until ${formatDateTime(expires)}`
					: undefined
			}
			variant="secondary"
		>
			{LOCATION_LABELS[backup.location]}
		</Badge>
	);
}

function Status({ status }: { status: BackupRecordDto["status"] }) {
	if (status === "ready") {
		return <span>{STATUS_LABELS.ready}</span>;
	}
	if (status === "failed") {
		return <span className="text-destructive">{STATUS_LABELS.failed}</span>;
	}
	return (
		<span className="text-foreground">
			<Loader2
				aria-hidden
				className="mr-1 inline size-3 animate-spin align-[-2px]"
			/>
			{STATUS_LABELS[status]}
		</span>
	);
}

/**
 * The line under the name: state, then size and age where the table has no
 * room for their columns, then who made it.
 */
function BackupMeta({
	backup,
	size,
}: {
	backup: BackupRecordDto;
	size: string | null;
}) {
	const formatDateTime = useFormatDateTime();
	return (
		<div className="mt-0.5 flex flex-wrap gap-x-2 text-muted-foreground text-xs">
			<Status status={backup.status} />
			{size ? (
				<span className="whitespace-nowrap tabular-nums lg:hidden">{size}</span>
			) : null}
			<span
				className="whitespace-nowrap lg:hidden"
				title={formatDateTime(backup.createdAt)}
			>
				<Ago at={backup.createdAt} />
			</span>
			{backup.createdBy ? (
				<span className="min-w-0 break-words">by {backup.createdBy.name}</span>
			) : null}
		</div>
	);
}

/**
 * One backup. A table row from `lg` up; below that the same cells flow as a
 * list item, and the actions move under the name when they do not fit.
 */
export function BackupRow({
	backup,
	busy,
	copying,
	onConfirm,
	onCopyOffsite,
	onSelect,
	selected,
	showLocation,
	view,
}: {
	backup: BackupRecordDto;
	busy: boolean;
	copying: boolean;
	onConfirm: (confirm: BackupConfirm) => void;
	onCopyOffsite: (backup: BackupRecordDto) => void;
	onSelect: (id: string, on: boolean) => void;
	selected: boolean;
	showLocation: boolean;
	view: BackupsResponse;
}) {
	const formatDateTime = useFormatDateTime();
	const { server } = usePanel();
	const actions = backupActions(backup, view);
	const restore = useCallback(
		() => onConfirm({ backup, kind: "restore" }),
		[backup, onConfirm]
	);
	const remove = useCallback(
		() => onConfirm({ backup, kind: "delete" }),
		[backup, onConfirm]
	);
	const copy = useCallback(
		() => onCopyOffsite(backup),
		[backup, onCopyOffsite]
	);
	const select = useCallback(
		(checked: boolean) => onSelect(backup.id, checked),
		[backup.id, onSelect]
	);
	// Deleting a local copy needs the agent; a remote-only one does not.
	const canDelete = canDeleteBackup(backup, view);
	const size =
		backup.sizeBytes > 0 || backup.status === "ready"
			? formatBytes(backup.sizeBytes)
			: null;
	return (
		<TableRow
			aria-busy={isBackupInFlight(backup)}
			className="max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:rounded-lg max-lg:py-2"
			data-state={selected ? "selected" : undefined}
		>
			<TableCell className="w-8 pr-0 max-lg:self-start max-lg:py-1">
				<Checkbox
					aria-label={`Select ${backup.name}`}
					checked={selected}
					disabled={!canDelete}
					onCheckedChange={select}
				/>
			</TableCell>
			<TableCell className="whitespace-normal max-lg:min-w-0 max-lg:flex-1 max-lg:basis-40 max-lg:px-2 max-lg:py-1 lg:w-full lg:max-w-0">
				<div className="flex min-w-0 items-center gap-2">
					<span
						className="min-w-0 break-words font-medium lg:truncate"
						title={backup.name}
					>
						{backup.name}
					</span>
					{showLocation ? <LocationBadge backup={backup} /> : null}
				</div>
				<BackupMeta backup={backup} size={size} />
				{backup.error ? (
					<p className="mt-0.5 break-words text-destructive text-xs">
						{backup.error}
					</p>
				) : null}
			</TableCell>
			<TableCell className="hidden text-right tabular-nums lg:table-cell">
				{size}
			</TableCell>
			<TableCell
				className="hidden text-muted-foreground lg:table-cell"
				title={formatDateTime(backup.createdAt)}
			>
				<Ago at={backup.createdAt} />
			</TableCell>
			<TableCell className="max-lg:ml-auto max-lg:py-1 max-lg:pl-0">
				<div className="flex justify-end gap-1">
					{actions.copyOffsite ? (
						<Button
							aria-label={`Copy ${backup.name} offsite`}
							disabled={busy || copying}
							onClick={copy}
							size="sm"
							variant="ghost"
						>
							{copying ? <Loader2 className="animate-spin" /> : <CloudUpload />}
							Copy offsite
						</Button>
					) : null}
					{actions.download ? (
						<Button
							aria-label={`Download ${backup.name}`}
							nativeButton={false}
							render={
								<a
									download
									href={api.backups.downloadUrl(server.id, backup.id)}
								/>
							}
							size="icon-sm"
							title="Download"
							variant="ghost"
						>
							<Download />
						</Button>
					) : null}
					<Button
						aria-label={`Restore ${backup.name}`}
						disabled={busy || !actions.restore}
						onClick={restore}
						size="sm"
						variant="outline"
					>
						<History /> Restore
					</Button>
					<Button
						aria-label={`Delete ${backup.name}`}
						disabled={busy || !canDelete}
						onClick={remove}
						size="icon-sm"
						title="Delete"
						variant="ghost"
					>
						<Trash2 />
					</Button>
				</div>
			</TableCell>
		</TableRow>
	);
}
