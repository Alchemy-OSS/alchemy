"use client";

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
import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import type { PendingUpload } from "@/lib/panel/dropped-files";
import { joinPath } from "@/lib/panel/paths";
import { sendWithWaits } from "@/lib/panel/rate-limit";
import { findUploadClashes } from "@/lib/panel/upload-clashes";

type Enqueue = (files: PendingUpload[], dir: string) => void;

interface Question {
	/** The files of `files` that are already on the server. */
	clashes: PendingUpload[];
	dir: string;
	files: PendingUpload[];
}

/** Names shown before the rest is counted. */
const NAMED_FILES = 5;

function UploadClashDialog({
	question: { clashes, dir, files },
	onClose,
	onUpload,
}: {
	question: Question;
	onClose: () => void;
	onUpload: Enqueue;
}) {
	const onOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				onClose();
			}
		},
		[onClose]
	);
	const replace = useCallback(() => {
		onUpload(files, dir);
		onClose();
	}, [dir, files, onClose, onUpload]);
	const skip = useCallback(() => {
		const skipped = new Set(clashes);
		onUpload(
			files.filter((upload) => !skipped.has(upload)),
			dir
		);
		onClose();
	}, [clashes, dir, files, onClose, onUpload]);
	const names = clashes.map((upload) =>
		joinPath(dir, upload.relativeDir, upload.file.name)
	);
	const one = clashes.length === 1;
	return (
		<AlertDialog onOpenChange={onOpenChange} open>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{one ? "Replace this file?" : `Replace ${clashes.length} files?`}
					</AlertDialogTitle>
					<AlertDialogDescription>
						{one ? "This file is" : "These files are"} already on the server. If
						you replace {one ? "it, its" : "them, their"} current content is
						lost.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<ul className="max-h-32 overflow-auto text-muted-foreground text-xs">
					{names.slice(0, NAMED_FILES).map((name) => (
						<li className="truncate" key={name}>
							/{name}
						</li>
					))}
					{names.length > NAMED_FILES ? (
						<li>and {names.length - NAMED_FILES} more</li>
					) : null}
				</ul>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					{files.length > clashes.length ? (
						<AlertDialogAction onClick={skip} variant="outline">
							Skip these
						</AlertDialogAction>
					) : null}
					<AlertDialogAction onClick={replace}>Replace</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/**
 * Uploads that ask first when they would replace files. Without an answer
 * from the server about what is there, nothing is uploaded.
 */
export function useUploadGuard(
	serverId: string,
	upload: Enqueue
): { dialog: ReactNode; enqueue: Enqueue } {
	/** Asked one after the other, the oldest first. */
	const [questions, setQuestions] = useState<Question[]>([]);
	const shown = useRef<boolean>(true);
	useEffect(() => {
		shown.current = true;
		return () => {
			shown.current = false;
		};
	}, []);

	const check = useCallback(
		async (files: PendingUpload[], dir: string) => {
			// Folders can take a while: each one that exists is looked into.
			const notice = files.some((file) => file.relativeDir !== "")
				? toast.loading("Checking for files with the same name…")
				: null;
			try {
				const clashes = await findUploadClashes(files, dir, (folder) =>
					sendWithWaits(() => api.files.list(serverId, folder))
				);
				if (clashes.length === 0) {
					upload(files, dir);
				} else if (shown.current) {
					setQuestions((prev) => [...prev, { clashes, dir, files }]);
				} else {
					toast.error(
						"Nothing was uploaded: some files are already on the server. Upload them again to choose what to do."
					);
				}
			} catch (error) {
				toast.error(
					`Nothing was uploaded. Could not check for files with the same name: ${errorMessage(error)}`
				);
			} finally {
				if (notice !== null) {
					toast.dismiss(notice);
				}
			}
		},
		[serverId, upload]
	);
	const enqueue = useCallback<Enqueue>(
		(files, dir) => {
			if (files.length > 0) {
				check(files, dir);
			}
		},
		[check]
	);

	const next = useCallback(() => setQuestions((prev) => prev.slice(1)), []);
	const question = questions.at(0);
	return {
		dialog: question ? (
			<UploadClashDialog onClose={next} onUpload={upload} question={question} />
		) : null,
		enqueue,
	};
}
