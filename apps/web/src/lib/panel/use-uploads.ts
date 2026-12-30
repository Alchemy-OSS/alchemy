"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { api } from "@/lib/api";

import {
	isPendingUpload,
	type UploadItem,
	UploadRunner,
} from "./upload-runner";

function later(run: () => void, ms: number): () => void {
	const timer = setTimeout(run, ms);
	return () => clearTimeout(timer);
}

/**
 * Upload queue with per-file progress, limited concurrency and retry.
 * `onSettled(dirs)` fires whenever the queue drains, with the directories
 * that received files (to refresh listings).
 */
export function useUploads(
	serverId: string,
	onSettled: (dirs: string[]) => void
) {
	const [items, setItems] = useState<UploadItem[]>([]);
	const onSettledRef = useRef(onSettled);

	useEffect(() => {
		onSettledRef.current = onSettled;
	}, [onSettled]);

	const runner = useMemo(
		() =>
			new UploadRunner({
				later,
				onChange: setItems,
				onSettled: (dirs) => onSettledRef.current(dirs),
				send: (item, onProgress) =>
					item.file
						? api.files.upload(
								serverId,
								item.targetDir,
								[item.file],
								onProgress
							)
						: api.files.mkdir(serverId, item.targetDir),
			}),
		[serverId]
	);

	return {
		active: items.some(isPendingUpload),
		clearFinished: runner.clearFinished,
		dismiss: runner.dismiss,
		enqueue: runner.enqueue,
		items,
		retry: runner.retry,
		retryFailed: runner.retryFailed,
	};
}
