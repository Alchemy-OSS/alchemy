"use client";

import { FILE_CHANGED_CODE } from "@alchemy/shared/file-write";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@alchemy/ui/components/alert-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { basename, dirname } from "@/lib/panel/paths";
import { panelKeys } from "@/lib/panel/queries";

export interface SaveFile {
	/** The save that was refused because the file is newer; null when none. */
	conflict: string | null;
	dismiss: () => void;
	/** Drop the edits and open the file as it is now. */
	reload: () => void;
	/** Resolves to true when `content` is in the file. */
	save: (
		content: string,
		options?: { overwrite?: boolean }
	) => Promise<boolean>;
}

/**
 * Saves an open file, and only on top of the version that was opened
 * (`revision`): a newer one in the file sets `conflict` instead, for
 * {@link FileChangedDialog}.
 */
export function useSaveFile(
	serverId: string,
	path: string,
	revision: string | undefined
): SaveFile {
	const queryClient = useQueryClient();
	const revisionRef = useRef(revision);
	const [conflict, setConflict] = useState<string | null>(null);

	const save = useCallback<SaveFile["save"]>(
		async (content, { overwrite = false } = {}) => {
			try {
				const written = await api.files.write(serverId, path, content, {
					expectedRevision: overwrite ? undefined : revisionRef.current,
				});
				revisionRef.current = written.revision;
				queryClient.setQueryData(panelKeys.fileContent(serverId, path), {
					content,
					revision: written.revision,
					size: new Blob([content]).size,
				});
				queryClient.invalidateQueries({
					queryKey: panelKeys.files(serverId, dirname(path)),
				});
				toast.success(`Saved ${basename(path)}`);
				return true;
			} catch (error) {
				if (
					error instanceof ApiRequestError &&
					error.code === FILE_CHANGED_CODE
				) {
					setConflict(content);
				} else {
					toast.error(`Save failed: ${errorMessage(error)}`);
				}
				return false;
			}
		},
		[path, queryClient, serverId]
	);

	const dismiss = useCallback(() => setConflict(null), []);
	const reload = useCallback(() => {
		setConflict(null);
		// Empties the query, so the editor closes and opens again with the new text.
		queryClient.resetQueries({
			queryKey: panelKeys.fileContent(serverId, path),
		});
	}, [path, queryClient, serverId]);

	return { conflict, dismiss, reload, save };
}

/** Asks what to do with a save that would replace somebody else's version. */
export function FileChangedDialog({
	file,
	onOverwrite,
	path,
}: {
	file: SaveFile;
	onOverwrite: () => void;
	path: string;
}) {
	const { dismiss } = file;
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				dismiss();
			}
		},
		[dismiss]
	);
	const overwrite = useCallback(() => {
		dismiss();
		onOverwrite();
	}, [dismiss, onOverwrite]);
	return (
		<AlertDialog onOpenChange={onOpenChange} open={file.conflict !== null}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{basename(path)} was changed in the meantime
					</AlertDialogTitle>
					<AlertDialogDescription>
						The game, SFTP or another member changed this file after you opened
						it. Nothing was saved yet. Reload shows the new version and drops
						your edits; Overwrite keeps yours and drops the new version.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Keep editing</AlertDialogCancel>
					<AlertDialogAction onClick={file.reload} variant="outline">
						Reload
					</AlertDialogAction>
					<AlertDialogAction onClick={overwrite} variant="destructive">
						Overwrite
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
