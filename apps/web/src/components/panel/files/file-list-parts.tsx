"use client";

import { Button } from "@alchemy/ui/components/button";
import { FolderUp, RefreshCw } from "lucide-react";
import { SkeletonOf } from "@/components/skullet";
import { errorMessage } from "@/lib/errors";
import { DEFAULT_SORT, EMPTY_SELECTION } from "@/lib/panel/files-list";
import type { ShortcutGroup } from "@/lib/shortcuts";
import { FileTable, type FileTableHandlers } from "./file-table";
import { SAMPLE_FILE_ENTRIES } from "./skeleton-samples";

const noop = () => undefined;

/** The skeleton's table is inert: nothing in it can be clicked. */
const SAMPLE_HANDLERS: FileTableHandlers = {
	onAction: noop,
	onContext: noop,
	onCursor: noop,
	onDragEnd: noop,
	onDragStart: noop,
	onOpen: noop,
	onRange: noop,
	onRenameCancel: noop,
	onRenameCommit: () => Promise.resolve(false),
	onSort: noop,
	onToggle: noop,
	onToggleAll: noop,
	onUp: noop,
};

const NO_PATHS: ReadonlySet<string> = new Set();

/** The file table's own shape while the folder is listed. */
export function ListSkeleton() {
	return (
		<SkeletonOf
			className="[--skullet-base:var(--background)]"
			data={null}
			id="panel-files-list"
			label="Loading files"
			sample={SAMPLE_FILE_ENTRIES}
		>
			{(entries) => (
				<FileTable
					canWrite={false}
					cutPaths={NO_PATHS}
					dir=""
					dropTarget={null}
					entries={entries}
					handlers={SAMPLE_HANDLERS}
					renaming={null}
					selection={EMPTY_SELECTION}
					showParent={false}
					sort={DEFAULT_SORT}
				/>
			)}
		</SkeletonOf>
	);
}

export function ListProblem({
	dir,
	error,
	onRetry,
	onUp,
}: {
	dir: string;
	error: unknown;
	onRetry: () => void;
	onUp: () => void;
}) {
	return (
		<div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
			<p className="text-muted-foreground text-sm">
				Couldn't list /{dir}: {errorMessage(error)}
			</p>
			<div className="flex gap-2">
				{dir ? (
					<Button onClick={onUp} size="sm" variant="outline">
						<FolderUp /> Up one level
					</Button>
				) : null}
				<Button onClick={onRetry} size="sm">
					<RefreshCw /> Retry
				</Button>
			</div>
		</div>
	);
}

export function fileShortcuts(canWrite: boolean): ShortcutGroup {
	return {
		heading: "Files",
		id: "files",
		items: [
			{ keys: ["↑", "↓"], label: "Move through the list" },
			{ keys: ["Enter"], label: "Open the file or folder" },
			{ keys: ["Backspace"], label: "Up one folder" },
			{ keys: ["abc"], label: "Type a name to jump to it" },
			{ keys: ["Space"], label: "Select the row" },
			{ keys: ["Shift", "↓"], label: "Select a range" },
			{ keys: ["Ctrl", "A"], label: "Select all" },
			{ keys: ["Esc"], label: "Clear the selection" },
			...(canWrite
				? [
						{ keys: ["F2"], label: "Rename" },
						{ keys: ["Del"], label: "Delete" },
						{ keys: ["Ctrl", "X"], label: "Cut" },
						{ keys: ["Ctrl", "C"], label: "Copy" },
						{ keys: ["Ctrl", "V"], label: "Paste into the open folder" },
					]
				: []),
			{ keys: ["Ctrl", "F"], label: "Search files" },
			{ keys: ["Ctrl", "Shift", "G"], label: "Go to a path" },
		],
		order: 100,
	};
}
