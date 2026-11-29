"use client";

import {
	FilePlus,
	FileText,
	FolderPlus,
	TextCursorInput,
	Upload,
} from "lucide-react";
import { useEffect } from "react";

import { type PaletteCommand, paletteStore } from "@/lib/command-palette";
import type { QuickFile } from "@/lib/panel/files-ops";

/** Ctrl + K on the Files page: the things you reach for, without the mouse. */
export function useFilePalette({
	canWrite,
	onGoToPath,
	onNewFile,
	onNewFolder,
	onOpenFile,
	onUpload,
	quick,
}: {
	canWrite: boolean;
	onGoToPath: () => void;
	onNewFile: () => void;
	onNewFolder: () => void;
	onOpenFile: (path: string) => void;
	onUpload: () => void;
	quick: readonly QuickFile[];
}) {
	useEffect(() => {
		const write: PaletteCommand[] = [
			{
				icon: <FilePlus />,
				id: "files-new-file",
				keywords: "create",
				label: "New file here",
				run: onNewFile,
			},
			{
				icon: <FolderPlus />,
				id: "files-new-folder",
				keywords: "create directory mkdir",
				label: "New folder here",
				run: onNewFolder,
			},
			{
				icon: <Upload />,
				id: "files-upload",
				label: "Upload files here",
				run: onUpload,
			},
		];
		const commands: PaletteCommand[] = [
			{
				icon: <TextCursorInput />,
				id: "files-go-to-path",
				keywords: "jump folder directory open",
				label: "Go to a path",
				run: onGoToPath,
				shortcut: ["Ctrl", "Shift", "G"],
			},
			...(canWrite ? write : []),
			...quick.map((file) => ({
				icon: <FileText />,
				id: `files-quick-${file.path}`,
				keywords: `${file.path} config edit`,
				label: `Open ${file.label}`,
				run: () => onOpenFile(file.path),
			})),
		];
		return paletteStore.register({
			commands,
			heading: "Files",
			id: "files",
			order: 20,
		});
	}, [
		canWrite,
		onGoToPath,
		onNewFile,
		onNewFolder,
		onOpenFile,
		onUpload,
		quick,
	]);
}
