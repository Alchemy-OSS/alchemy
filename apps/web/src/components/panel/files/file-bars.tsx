"use client";

import { Button } from "@alchemy/ui/components/button";
import {
	Archive,
	ArchiveRestore,
	ClipboardPaste,
	Copy,
	CopyPlus,
	Download,
	FolderInput,
	Scissors,
	Trash2,
	X,
} from "lucide-react";
import { useCallback } from "react";

import { Keys } from "@/components/keys";
import { type SelectionSummary, selectionLabel } from "@/lib/panel/files-list";
import { clipboardLabel, type FileClipboard } from "@/lib/panel/files-ops";
import { formatBytes } from "@/lib/panel/format";

import type { BulkActionKey } from "./file-actions";
import { HeaderBar } from "./file-table";

function BulkButton({
	action,
	children,
	destructive,
	onAction,
	title,
}: {
	action: BulkActionKey;
	children: React.ReactNode;
	destructive?: boolean;
	onAction: (key: BulkActionKey) => void;
	title?: string;
}) {
	const onClick = useCallback(() => onAction(action), [action, onAction]);
	return (
		<Button
			onClick={onClick}
			size="xs"
			title={title}
			variant={destructive ? "destructive" : "ghost"}
		>
			{children}
		</Button>
	);
}

/** What is selected and everything that can be done with it, one click away. */
export function SelectionBar({
	canWrite,
	onAction,
	onClear,
	onExtract,
	summary,
}: {
	canWrite: boolean;
	onAction: (key: BulkActionKey) => void;
	onClear: () => void;
	/** Set when the selection is one archive. */
	onExtract: (() => void) | null;
	summary: SelectionSummary;
}) {
	return (
		<HeaderBar>
			<div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 px-3 py-1">
				<span
					aria-live="polite"
					className="mr-2 font-medium text-foreground text-xs tabular-nums"
					role="status"
				>
					{selectionLabel(summary, formatBytes)}
				</span>
				{summary.files > 0 ? (
					<BulkButton action="download" onAction={onAction}>
						<Download /> Download
					</BulkButton>
				) : null}
				{canWrite ? (
					<>
						<BulkButton action="cut" onAction={onAction} title="Cut (Ctrl X)">
							<Scissors /> Cut
						</BulkButton>
						<BulkButton action="clip" onAction={onAction} title="Copy (Ctrl C)">
							<Copy /> Copy
						</BulkButton>
						<BulkButton action="move" onAction={onAction}>
							<FolderInput /> Move to
						</BulkButton>
						<BulkButton action="copy" onAction={onAction}>
							<CopyPlus /> Copy to
						</BulkButton>
						<BulkButton action="compress" onAction={onAction}>
							<Archive /> Compress
						</BulkButton>
						{onExtract ? (
							<Button onClick={onExtract} size="xs" variant="ghost">
								<ArchiveRestore /> Extract
							</Button>
						) : null}
						<BulkButton
							action="delete"
							destructive
							onAction={onAction}
							title="Delete (Del)"
						>
							<Trash2 /> Delete
						</BulkButton>
					</>
				) : null}
				<Button
					aria-label="Clear selection"
					className="ml-auto"
					onClick={onClear}
					size="icon-xs"
					title="Clear selection (Esc)"
					variant="ghost"
				>
					<X />
				</Button>
			</div>
		</HeaderBar>
	);
}

/** Files cut or copied, waiting to be pasted into the open folder. */
export function ClipboardBar({
	clipboard,
	onClear,
	onPaste,
	pasting,
}: {
	clipboard: FileClipboard;
	onClear: () => void;
	onPaste: () => void;
	pasting: boolean;
}) {
	return (
		<HeaderBar>
			<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1">
				<span className="min-w-0 truncate text-muted-foreground text-xs">
					<span className="font-medium text-foreground">
						{clipboardLabel(clipboard)}
					</span>
					{clipboard.mode === "move"
						? ". Open the folder to move to, then paste."
						: ". Open the folder to copy to, then paste."}
				</span>
				<Button
					className="ml-auto"
					disabled={pasting}
					onClick={onPaste}
					size="xs"
					variant="outline"
				>
					<ClipboardPaste /> Paste here
					<Keys className="hidden sm:inline-flex" keys={["Ctrl", "V"]} />
				</Button>
				<Button
					aria-label="Forget the cut or copied files"
					onClick={onClear}
					size="icon-xs"
					variant="ghost"
				>
					<X />
				</Button>
			</div>
		</HeaderBar>
	);
}
