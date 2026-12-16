"use client";

import type {
	BackupRecordDto,
	BackupsResponse,
} from "@alchemy/shared/backups-offsite";
import { History, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo } from "react";

import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import { backupActions } from "@/lib/panel/backups";
import { DEFAULT_BACKUP_SORT, sortBackupsBy } from "@/lib/panel/backups-pro";

import type { BackupConfirm } from "./backup-confirm";

/** What the command palette offers while the Backups tab is open. */
export function useBackupCommands({
	agentOnline,
	all,
	busy,
	focusSearch,
	onCreate,
	selectedCount,
	setConfirm,
	view,
}: {
	agentOnline: boolean;
	all: readonly BackupRecordDto[];
	busy: boolean;
	focusSearch: () => boolean;
	onCreate: () => void;
	selectedCount: number;
	setConfirm: (confirm: BackupConfirm) => void;
	view: BackupsResponse | undefined;
}) {
	const newestReady = useMemo(
		() =>
			sortBackupsBy(
				all.filter((backup) => backup.status === "ready"),
				DEFAULT_BACKUP_SORT
			)[0] ?? null,
		[all]
	);
	const canRestoreNewest =
		newestReady !== null &&
		view !== undefined &&
		backupActions(newestReady, view).restore &&
		!busy;
	const commands = useMemo<PaletteCommand[]>(() => {
		const list: PaletteCommand[] = [
			{
				disabled: !agentOnline,
				hint: agentOnline ? undefined : "The server is asleep",
				icon: <Plus />,
				id: "backups-create",
				keywords: "new snapshot save",
				label: "Create a backup now",
				run: onCreate,
				shortcut: ["N"],
			},
			{
				icon: <Search />,
				id: "backups-search",
				keywords: "find filter",
				label: "Search backups",
				run: () => {
					// The palette gives focus back as it closes; go after that.
					window.setTimeout(focusSearch, 80);
				},
				shortcut: ["F"],
			},
		];
		if (newestReady) {
			list.push({
				disabled: !canRestoreNewest,
				hint: newestReady.name,
				icon: <History />,
				id: "backups-restore-newest",
				keywords: "roll back undo latest",
				label: "Restore the newest backup",
				run: () => setConfirm({ backup: newestReady, kind: "restore" }),
			});
		}
		if (selectedCount > 0) {
			list.push({
				disabled: busy,
				icon: <Trash2 />,
				id: "backups-delete-selected",
				keywords: "remove bulk",
				label: `Delete ${selectedCount} selected backup${selectedCount === 1 ? "" : "s"}`,
				run: () => setConfirm({ kind: "bulk" }),
			});
		}
		return list;
	}, [
		agentOnline,
		busy,
		canRestoreNewest,
		focusSearch,
		newestReady,
		onCreate,
		selectedCount,
		setConfirm,
	]);
	useEffect(
		() =>
			paletteStore.register({
				commands,
				heading: "Backups",
				id: "backups",
				order: 20,
			}),
		[commands]
	);
}
