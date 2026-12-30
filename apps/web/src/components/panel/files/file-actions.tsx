"use client";

import type { FileEntry } from "@alchemy/shared/protocol";
import {
	ContextMenuItem,
	ContextMenuSeparator,
} from "@alchemy/ui/components/context-menu";
import {
	DropdownMenuItem,
	DropdownMenuSeparator,
} from "@alchemy/ui/components/dropdown-menu";
import {
	Archive,
	ArchiveRestore,
	Copy,
	CopyPlus,
	Download,
	FolderInput,
	FolderOpen,
	KeyRound,
	Link2,
	type LucideIcon,
	Pencil,
	Scissors,
	SquarePen,
	Trash2,
} from "lucide-react";
import { Fragment, useCallback } from "react";

import { Keys } from "@/components/keys";
import { leadsToFile, leadsToFolder } from "@/lib/panel/files-open";
import { isArchive } from "@/lib/panel/paths";

import { usePanel } from "../panel-context";

export type EntryActionKey =
	| "open"
	| "edit"
	| "download"
	| "rename"
	| "cut"
	| "clip"
	| "move"
	| "copy"
	| "compress"
	| "extract"
	| "chmod"
	| "copy-path"
	| "delete";

export interface EntryAction {
	destructive?: boolean;
	icon: LucideIcon;
	key: EntryActionKey;
	/** Keys that do the same from the list, shown beside the label. */
	keys?: readonly string[];
	label: string;
	/** Draw a separator before this item. */
	separator?: boolean;
}

/** What can be done with several selected rows at once. */
export type BulkActionKey =
	| "download"
	| "cut"
	| "clip"
	| "move"
	| "copy"
	| "compress"
	| "delete";

/** Actions for an entry; without `canWrite` (files.write) only read actions. */
export function entryActions(entry: FileEntry, canWrite = true): EntryAction[] {
	const actions: EntryAction[] = [];
	if (leadsToFolder(entry)) {
		actions.push({ icon: FolderOpen, key: "open", label: "Open" });
	} else {
		if (entry.editable) {
			actions.push({
				icon: SquarePen,
				key: "edit",
				label: canWrite ? "Edit" : "View",
			});
		}
		actions.push({ icon: Download, key: "download", label: "Download" });
	}
	const copyPath: EntryAction = {
		icon: Link2,
		key: "copy-path",
		label: "Copy path",
	};
	if (!canWrite) {
		actions.push({ ...copyPath, separator: true });
		return actions;
	}
	actions.push(
		{
			icon: Pencil,
			key: "rename",
			keys: ["F2"],
			label: "Rename",
			separator: true,
		},
		{ icon: Scissors, key: "cut", keys: ["Ctrl", "X"], label: "Cut" },
		{ icon: Copy, key: "clip", keys: ["Ctrl", "C"], label: "Copy" },
		{ icon: FolderInput, key: "move", label: "Move to…" },
		{ icon: CopyPlus, key: "copy", label: "Copy to…" },
		{ icon: Archive, key: "compress", label: "Compress…", separator: true }
	);
	if (leadsToFile(entry) && isArchive(entry.name)) {
		actions.push({ icon: ArchiveRestore, key: "extract", label: "Extract…" });
	}
	actions.push(
		{ icon: KeyRound, key: "chmod", label: "Permissions…" },
		copyPath,
		{
			destructive: true,
			icon: Trash2,
			key: "delete",
			keys: ["Del"],
			label: "Delete",
			separator: true,
		}
	);
	return actions;
}

export interface BulkAction extends Omit<EntryAction, "key"> {
	key: BulkActionKey;
}

/** Actions for several selected rows, for the context menu. */
export function bulkActions(
	canWrite: boolean,
	canDownload: boolean
): BulkAction[] {
	const actions: BulkAction[] = [];
	if (canDownload) {
		actions.push({ icon: Download, key: "download", label: "Download" });
	}
	if (!canWrite) {
		return actions;
	}
	actions.push(
		{
			icon: Scissors,
			key: "cut",
			keys: ["Ctrl", "X"],
			label: "Cut",
			separator: true,
		},
		{ icon: Copy, key: "clip", keys: ["Ctrl", "C"], label: "Copy" },
		{ icon: FolderInput, key: "move", label: "Move to…" },
		{ icon: CopyPlus, key: "copy", label: "Copy to…" },
		{ icon: Archive, key: "compress", label: "Compress…", separator: true },
		{
			destructive: true,
			icon: Trash2,
			key: "delete",
			keys: ["Del"],
			label: "Delete",
			separator: true,
		}
	);
	return actions;
}

function BulkItem({
	action,
	onAction,
}: {
	action: BulkAction;
	onAction: (key: BulkActionKey) => void;
}) {
	const onClick = useCallback(
		() => onAction(action.key),
		[action.key, onAction]
	);
	const Icon = action.icon;
	return (
		<ContextMenuItem
			onClick={onClick}
			variant={action.destructive ? "destructive" : "default"}
		>
			<Icon />
			{action.label}
			{action.keys ? <Keys className="ml-auto" keys={action.keys} /> : null}
		</ContextMenuItem>
	);
}

/** Context menu items for a right click on one of several selected rows. */
export function BulkMenuItems({
	canDownload,
	onAction,
}: {
	canDownload: boolean;
	onAction: (key: BulkActionKey) => void;
}) {
	const { can } = usePanel();
	return (
		<>
			{bulkActions(can("files.write"), canDownload).map((action, index) => (
				<Fragment key={action.key}>
					{action.separator && index > 0 ? <ContextMenuSeparator /> : null}
					<BulkItem action={action} onAction={onAction} />
				</Fragment>
			))}
		</>
	);
}

function ActionItem({
	action,
	entry,
	onAction,
	variant,
}: {
	action: EntryAction;
	entry: FileEntry;
	onAction: (key: EntryActionKey, entry: FileEntry) => void;
	variant: "dropdown" | "context";
}) {
	const onClick = useCallback(
		() => onAction(action.key, entry),
		[action.key, entry, onAction]
	);
	const Icon = action.icon;
	const Item = variant === "dropdown" ? DropdownMenuItem : ContextMenuItem;
	return (
		<Item
			onClick={onClick}
			variant={action.destructive ? "destructive" : "default"}
		>
			<Icon />
			{action.label}
			{action.keys ? <Keys className="ml-auto" keys={action.keys} /> : null}
		</Item>
	);
}

/** Menu items for an entry, for either a dropdown or a context menu. */
export function EntryMenuItems({
	entry,
	onAction,
	variant,
}: {
	entry: FileEntry;
	onAction: (key: EntryActionKey, entry: FileEntry) => void;
	variant: "dropdown" | "context";
}) {
	const { can } = usePanel();
	const Separator =
		variant === "dropdown" ? DropdownMenuSeparator : ContextMenuSeparator;
	return (
		<>
			{entryActions(entry, can("files.write")).map((action, index) => (
				<Fragment key={action.key}>
					{action.separator && index > 0 ? <Separator /> : null}
					<ActionItem
						action={action}
						entry={entry}
						onAction={onAction}
						variant={variant}
					/>
				</Fragment>
			))}
		</>
	);
}
