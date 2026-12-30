"use client";

import type {
	BackupRecordDto,
	BackupsResponse,
	DeleteBackupScope,
} from "@alchemy/shared/backups-offsite";
import {
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { useCallback } from "react";
import { Ago } from "@/components/ago-time";
import { bulkDeletePlan, restoreImpact } from "@/lib/panel/backups-pro";
import { formatBytes } from "@/lib/panel/format";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

/** Confirmation dialog bodies of the Backups tab: delete one, delete many, restore. */

/**
 * Phone drawers pin the footer above the body's own bottom padding, which
 * lifts it over the last line of text. This puts it flush with the edge.
 */
const FOOTER = "max-md:-bottom-5!";

export function DeleteDialogBody({
	backup,
	onDelete,
}: {
	backup: BackupRecordDto;
	onDelete: (scope: DeleteBackupScope) => void;
}) {
	const deleteLocal = useCallback(() => onDelete("local"), [onDelete]);
	const deleteRemote = useCallback(() => onDelete("remote"), [onDelete]);
	const deleteAll = useCallback(() => onDelete("all"), [onDelete]);
	if (backup.location !== "both") {
		return (
			<>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete "{backup.name}"?</AlertDialogTitle>
					<AlertDialogDescription>
						{backup.location === "remote"
							? "The offsite copy is permanently deleted."
							: "The backup archive is permanently deleted from the server's disk."}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter className={FOOTER}>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction onClick={deleteAll} variant="destructive">
						Delete
					</AlertDialogAction>
				</AlertDialogFooter>
			</>
		);
	}
	return (
		<>
			<AlertDialogHeader>
				<AlertDialogTitle>Delete "{backup.name}"?</AlertDialogTitle>
				<AlertDialogDescription>
					This backup exists on the server and offsite. Free disk space by
					deleting only the local copy, or delete both.
				</AlertDialogDescription>
			</AlertDialogHeader>
			<AlertDialogFooter className={`flex-wrap ${FOOTER}`}>
				<AlertDialogCancel>Cancel</AlertDialogCancel>
				<AlertDialogAction onClick={deleteRemote} variant="outline">
					Offsite copy only
				</AlertDialogAction>
				<AlertDialogAction onClick={deleteLocal} variant="outline">
					Local copy only
				</AlertDialogAction>
				<AlertDialogAction onClick={deleteAll} variant="destructive">
					Delete both
				</AlertDialogAction>
			</AlertDialogFooter>
		</>
	);
}

/** How many names the bulk delete confirmation lists before "and N more". */
const BULK_NAMES_SHOWN = 6;

export function BulkDeleteDialogBody({
	backups,
	onDelete,
	selected,
	view,
}: {
	backups: readonly BackupRecordDto[];
	onDelete: (targets: BackupRecordDto[]) => void;
	selected: ReadonlySet<string>;
	view: BackupsResponse;
}) {
	const plan = bulkDeletePlan(backups, selected, view);
	const confirm = useCallback(
		() => onDelete(plan.targets),
		[onDelete, plan.targets]
	);
	const count = plan.targets.length;
	const more = count - BULK_NAMES_SHOWN;
	return (
		<>
			<AlertDialogHeader>
				<AlertDialogTitle>
					Delete {count} backup{count === 1 ? "" : "s"}?
				</AlertDialogTitle>
				<AlertDialogDescription>
					They are permanently deleted. This frees{" "}
					{formatBytes(plan.localBytes)} on the server's disk
					{plan.offsiteCopies > 0
						? ` and removes ${plan.offsiteCopies} offsite cop${plan.offsiteCopies === 1 ? "y" : "ies"}`
						: ""}
					.
				</AlertDialogDescription>
			</AlertDialogHeader>
			<ul className="grid gap-1 text-sm">
				{plan.targets.slice(0, BULK_NAMES_SHOWN).map((backup) => (
					<li className="flex justify-between gap-3" key={backup.id}>
						<span className="truncate">{backup.name}</span>
						<span className="shrink-0 text-muted-foreground tabular-nums">
							<Ago at={backup.createdAt} />
						</span>
					</li>
				))}
				{more > 0 ? (
					<li className="text-muted-foreground">and {more} more</li>
				) : null}
			</ul>
			{plan.skipped.length > 0 ? (
				<p className="text-muted-foreground text-sm">
					{plan.skipped.length} selected backup
					{plan.skipped.length === 1 ? " is" : "s are"} busy or out of reach and
					will be kept.
				</p>
			) : null}
			<AlertDialogFooter className={FOOTER}>
				<AlertDialogCancel>Cancel</AlertDialogCancel>
				<AlertDialogAction
					disabled={count === 0}
					onClick={confirm}
					variant="destructive"
				>
					Delete {count} backup{count === 1 ? "" : "s"}
				</AlertDialogAction>
			</AlertDialogFooter>
		</>
	);
}

export function RestoreDialogBody({
	backup,
	backups,
	onRestore,
}: {
	backup: BackupRecordDto;
	backups: readonly BackupRecordDto[];
	onRestore: () => void;
}) {
	const formatDateTime = useFormatDateTime();
	const impact = restoreImpact(backup, backups);
	return (
		<>
			<AlertDialogHeader>
				<AlertDialogTitle>Restore "{backup.name}"?</AlertDialogTitle>
				<AlertDialogDescription>
					Made {formatDateTime(backup.createdAt)}
					{backup.sizeBytes > 0 ? `, ${formatBytes(backup.sizeBytes)}` : ""}.
					The server goes back to how it was then.
				</AlertDialogDescription>
			</AlertDialogHeader>
			<ul className="grid list-disc gap-1.5 pl-5 text-sm">
				{backup.location === "remote" ? (
					<li>The offsite copy is downloaded to the server first.</li>
				) : null}
				<li>The server stops, then restarts when the restore is done.</li>
				<li>The current data folder is replaced with this backup.</li>
				<li>
					Everything changed in the last{" "}
					<span className="font-medium">{impact.lostSpan}</span> is lost.
				</li>
			</ul>
			<p className="text-muted-foreground text-sm">
				{impact.newer
					? `Your newest backup, "${impact.newer.name}", is ${impact.newer.age} old. Create a new one first if you want a way back to right now.`
					: "No backup is newer than this one, so there is no way back to how the server is now. Create a backup first if you might need it."}
			</p>
			<AlertDialogFooter className={FOOTER}>
				<AlertDialogCancel>Cancel</AlertDialogCancel>
				<AlertDialogAction onClick={onRestore} variant="destructive">
					Restore and restart
				</AlertDialogAction>
			</AlertDialogFooter>
		</>
	);
}
