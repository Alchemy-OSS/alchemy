"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import {
	planTransfer,
	type TransferItem,
	type TransferMode,
	transferDoneLabel,
} from "@/lib/panel/files-ops";
import { dirname } from "@/lib/panel/paths";
import { panelKeys } from "@/lib/panel/queries";

export interface RunOptions {
	/** Directories whose listings should be refreshed afterwards. */
	dirs: string[];
	error: string;
	success?: string;
}

/** Wraps file operations with toasts and listing invalidation. */
export function useFileOps(serverId: string) {
	const queryClient = useQueryClient();

	const refresh = useCallback(
		(dirs: string[]) => {
			for (const dir of new Set(dirs)) {
				queryClient.invalidateQueries({
					queryKey: panelKeys.files(serverId, dir),
				});
			}
		},
		[queryClient, serverId]
	);

	const run = useCallback(
		async (
			fn: () => Promise<unknown>,
			options: RunOptions
		): Promise<boolean> => {
			try {
				await fn();
				if (options.success) {
					toast.success(options.success);
				}
				return true;
			} catch (error) {
				toast.error(`${options.error}: ${errorMessage(error)}`);
				return false;
			} finally {
				refresh(options.dirs);
			}
		},
		[refresh]
	);

	return { refresh, run };
}

/** Move or copy `paths` into `destination`; true when all of it was done. */
export type TransferFn = (
	paths: readonly string[],
	destination: string,
	mode: TransferMode
) => Promise<boolean>;

function touchedDirs(items: readonly TransferItem[]): string[] {
	return items.flatMap((item) => [dirname(item.from), dirname(item.to)]);
}

/**
 * Move or copy files into a folder: the one path behind the dialog, cut and
 * paste, and drag and drop. A finished move offers Undo. `onMoved` hears
 * every path that changed, so the caller can keep its own records right.
 */
export function useTransfer(
	serverId: string,
	onMoved?: (items: readonly TransferItem[]) => void
): TransferFn {
	const { refresh } = useFileOps(serverId);

	/** Runs the items one by one; returns the ones that were done. */
	const apply = useCallback(
		async (
			items: readonly TransferItem[],
			mode: TransferMode,
			failed: string
		): Promise<{ done: TransferItem[]; ok: boolean }> => {
			const done: TransferItem[] = [];
			let ok = true;
			try {
				for (const item of items) {
					// One at a time on purpose: the load stays predictable and an
					// error names the item it stopped at.
					// biome-ignore lint/performance/noAwaitInLoops: sequential file operations
					await (mode === "move"
						? api.files.rename(serverId, item.from, item.to)
						: api.files.copy(serverId, item.from, item.to));
					done.push(item);
				}
			} catch (error) {
				ok = false;
				const rest =
					done.length > 0
						? ` (${done.length} of ${items.length} done before that)`
						: "";
				toast.error(`${failed}: ${errorMessage(error)}${rest}`);
			}
			refresh(touchedDirs(items));
			if (mode === "move" && done.length > 0) {
				onMoved?.(done);
			}
			return { done, ok };
		},
		[onMoved, refresh, serverId]
	);

	return useCallback(
		async (
			paths: readonly string[],
			destination: string,
			mode: TransferMode
		): Promise<boolean> => {
			const plan = planTransfer(paths, destination, mode);
			if (!plan.ok) {
				toast.error(plan.error);
				return false;
			}
			if (plan.items.length === 0) {
				return false;
			}
			const { done, ok } = await apply(
				plan.items,
				mode,
				mode === "move" ? "Move failed" : "Copy failed"
			);
			if (!ok) {
				return false;
			}
			const label = transferDoneLabel(mode, done.length, destination);
			if (mode === "copy") {
				toast.success(label);
				return true;
			}
			toast.success(label, {
				action: {
					label: "Undo",
					onClick: () => {
						const back = done.map((item) => ({ from: item.to, to: item.from }));
						apply(back.reverse(), "move", "Undo failed").then((result) => {
							if (result.ok) {
								toast.success("Move undone");
							}
						});
					},
				},
			});
			return true;
		},
		[apply]
	);
}
