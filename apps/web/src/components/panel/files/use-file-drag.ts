"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { errorMessage } from "@/lib/errors";
import {
	dragHasFiles,
	filesFromDataTransfer,
	type PendingUpload,
} from "@/lib/panel/dropped-files";
import { planTransfer, type TransferMode } from "@/lib/panel/files-ops";

import { DROP_PATH_ATTR } from "./file-table";
import type { TransferFn } from "./use-file-ops";

/** The folder under the pointer that a dragged row can be dropped into. */
function dropFolder(event: React.DragEvent): string | null {
	const target = event.target as HTMLElement | null;
	return (
		target?.closest?.(`[${DROP_PATH_ATTR}]`)?.getAttribute(DROP_PATH_ATTR) ??
		null
	);
}

/** Holding Ctrl (or Option on a Mac) while dropping copies instead of moving. */
function dragMode(event: React.DragEvent): TransferMode {
	return event.ctrlKey || event.altKey ? "copy" : "move";
}

export interface DropZoneHandlers {
	onDragLeave: (event: React.DragEvent) => void;
	onDragOver: (event: React.DragEvent) => void;
	onDrop: (event: React.DragEvent) => void;
}

/**
 * Both kinds of drag in the file list: rows dragged onto a folder, the ".."
 * row or the breadcrumb (move, or copy with Ctrl), and files dragged in from
 * the desktop (upload into the open folder).
 */
export function useFileDrag({
	canWrite,
	dir,
	enqueue,
	transfer,
}: {
	canWrite: boolean;
	dir: string;
	enqueue: (files: PendingUpload[], dir: string) => void;
	transfer: TransferFn;
}) {
	/** Files from the desktop are being dragged over the list. */
	const [uploading, setUploading] = useState(false);
	/** Folder that rows of the list are being dragged over. */
	const [dropTarget, setDropTarget] = useState<string | null>(null);
	const depth = useRef(0);
	const rowPaths = useRef<string[] | null>(null);

	const startRows = useCallback((paths: string[], event: React.DragEvent) => {
		rowPaths.current = paths;
		event.dataTransfer.effectAllowed = "copyMove";
		event.dataTransfer.setData(
			"text/plain",
			paths.map((path) => `/${path}`).join("\n")
		);
	}, []);
	const endRows = useCallback(() => {
		rowPaths.current = null;
		setDropTarget(null);
	}, []);

	const onRowsDragOver = useCallback((event: React.DragEvent) => {
		const paths = rowPaths.current;
		if (!paths) {
			return;
		}
		const folder = dropFolder(event);
		const mode = dragMode(event);
		if (folder !== null && planTransfer(paths, folder, mode).ok) {
			event.preventDefault();
			event.dataTransfer.dropEffect = mode;
			setDropTarget(folder);
		} else {
			setDropTarget(null);
		}
	}, []);
	const onRowsDrop = useCallback(
		(event: React.DragEvent) => {
			const paths = rowPaths.current;
			const folder = dropFolder(event);
			rowPaths.current = null;
			setDropTarget(null);
			if (paths && folder !== null) {
				event.preventDefault();
				transfer(paths, folder, dragMode(event));
			}
		},
		[transfer]
	);
	const onRowsDragLeave = useCallback((event: React.DragEvent) => {
		const next = event.relatedTarget as Node | null;
		if (rowPaths.current && !(next && event.currentTarget.contains(next))) {
			setDropTarget(null);
		}
	}, []);

	const onDragEnter = useCallback(
		(event: React.DragEvent) => {
			if (rowPaths.current || !(canWrite && dragHasFiles(event))) {
				return;
			}
			event.preventDefault();
			depth.current += 1;
			setUploading(true);
		},
		[canWrite]
	);
	const onDragOver = useCallback(
		(event: React.DragEvent) => {
			if (rowPaths.current) {
				onRowsDragOver(event);
			} else if (canWrite && dragHasFiles(event)) {
				event.preventDefault();
				event.dataTransfer.dropEffect = "copy";
			}
		},
		[canWrite, onRowsDragOver]
	);
	const onDragLeave = useCallback(
		(event: React.DragEvent) => {
			if (rowPaths.current) {
				onRowsDragLeave(event);
				return;
			}
			if (!dragHasFiles(event)) {
				return;
			}
			depth.current = Math.max(0, depth.current - 1);
			if (depth.current === 0) {
				setUploading(false);
			}
		},
		[onRowsDragLeave]
	);
	const onDrop = useCallback(
		(event: React.DragEvent) => {
			if (rowPaths.current) {
				onRowsDrop(event);
				return;
			}
			if (!(canWrite && dragHasFiles(event))) {
				return;
			}
			event.preventDefault();
			depth.current = 0;
			setUploading(false);
			// Must read DataTransfer synchronously inside the event.
			filesFromDataTransfer(event.dataTransfer)
				.then((pending) => enqueue(pending, dir))
				.catch((error: unknown) =>
					toast.error(`Couldn't read dropped files: ${errorMessage(error)}`)
				);
		},
		[canWrite, dir, enqueue, onRowsDrop]
	);

	/** For places that only take rows, such as the breadcrumb. */
	const rowZone = useMemo<DropZoneHandlers>(
		() => ({
			onDragLeave: onRowsDragLeave,
			onDragOver: onRowsDragOver,
			onDrop: onRowsDrop,
		}),
		[onRowsDragLeave, onRowsDragOver, onRowsDrop]
	);
	/** For the list: rows and files from the desktop. */
	const listZone = useMemo(
		() => ({ onDragEnter, onDragLeave, onDragOver, onDrop }),
		[onDragEnter, onDragLeave, onDragOver, onDrop]
	);

	return { dropTarget, endRows, listZone, rowZone, startRows, uploading };
}
