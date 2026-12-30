"use client";

import type { FileEntry } from "@alchemy/shared/protocol";

import { ChmodDialog, ExtractDialog, RenameDialog } from "./file-dialogs-entry";
import { NewEntryDialog, PullDialog } from "./file-dialogs-new";
import {
	CompressDialog,
	DeleteDialog,
	MoveCopyDialog,
} from "./file-dialogs-paths";
import type { TransferFn } from "./use-file-ops";

export type FileDialogState =
	| { kind: "rename"; entry: FileEntry }
	| { kind: "move" | "copy" | "compress" | "delete"; paths: string[] }
	| { kind: "extract" | "chmod"; entry: FileEntry }
	| { kind: "new-file" | "new-folder" | "pull" };

/** Renders the active file-manager dialog. */
export function FileDialogs({
	state,
	dir,
	serverId,
	onClose,
	onCreatedFile,
	onDeleted,
	onTransfer,
}: {
	state: FileDialogState | null;
	dir: string;
	serverId: string;
	onClose: () => void;
	onCreatedFile: (path: string) => void;
	onDeleted: (paths: string[]) => void;
	/** Moves or copies; resolves with the paths that are left to do. */
	onTransfer: TransferFn;
}) {
	if (!state) {
		return null;
	}
	const common = { dir, onClose, serverId };
	switch (state.kind) {
		case "rename":
			return <RenameDialog {...common} entry={state.entry} />;
		case "move":
		case "copy":
			return (
				<MoveCopyDialog
					{...common}
					kind={state.kind}
					onTransfer={onTransfer}
					paths={state.paths}
				/>
			);
		case "compress":
			return <CompressDialog {...common} paths={state.paths} />;
		case "extract":
			return <ExtractDialog {...common} entry={state.entry} />;
		case "chmod":
			return <ChmodDialog {...common} entry={state.entry} />;
		case "new-file":
		case "new-folder":
			return (
				<NewEntryDialog
					{...common}
					kind={state.kind}
					onCreatedFile={onCreatedFile}
				/>
			);
		case "pull":
			return <PullDialog {...common} />;
		case "delete":
			return (
				<DeleteDialog {...common} onDeleted={onDeleted} paths={state.paths} />
			);
		default:
			return null;
	}
}
