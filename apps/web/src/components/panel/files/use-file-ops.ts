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
import {
	leftPaths,
	runTransfer,
	type TransferOutcome,
	type TransferResult,
	transferProblem,
} from "@/lib/panel/transfer-run";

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

/** Time to read which items were left over, and to click Undo. */
const PROBLEM_TOAST_MS = 15_000;

/** Move or copy `paths` into `destination`; tells which paths are left. */
export type TransferFn = (
	paths: readonly string[],
	destination: string,
	mode: TransferMode
) => Promise<TransferOutcome>;

function touchedDirs(items: readonly TransferItem[]): string[] {
	return items.flatMap((item) => [dirname(item.from), dirname(item.to)]);
}

/**
 * Move or copy files into a folder: the one path behind the dialog, cut and
 * paste, and drag and drop. A move offers Undo for the items that were
 * moved. `onMoved` hears every path that changed, so the caller can keep its
 * own records right.
 */
export function useTransfer(
	serverId: string,
	onMoved?: (items: readonly TransferItem[]) => void
): TransferFn {
	const { refresh } = useFileOps(serverId);

	const apply = useCallback(
		async (
			items: readonly TransferItem[],
			mode: TransferMode
		): Promise<TransferResult> => {
			const result = await runTransfer(items, (item) =>
				mode === "move"
					? api.files.rename(serverId, item.from, item.to)
					: api.files.copy(serverId, item.from, item.to)
			);
			refresh(touchedDirs(items));
			if (mode === "move" && result.done.length > 0) {
				onMoved?.(result.done);
			}
			return result;
		},
		[onMoved, refresh, serverId]
	);

	const undo = useCallback(
		async (moved: readonly TransferItem[]) => {
			const back = moved.map((item) => ({ from: item.to, to: item.from }));
			const result = await apply(back.reverse(), "move");
			const { length } = result.done;
			if (length === moved.length) {
				toast.success("Move undone");
				return;
			}
			toast.error(
				length === 0
					? "Undo failed"
					: `Moved ${length} of ${moved.length} items back`,
				{ description: transferProblem(result), duration: PROBLEM_TOAST_MS }
			);
		},
		[apply]
	);

	return useCallback(
		async (
			paths: readonly string[],
			destination: string,
			mode: TransferMode
		): Promise<TransferOutcome> => {
			const plan = planTransfer(paths, destination, mode);
			if (!plan.ok) {
				toast.error(plan.error);
				return { left: [...paths], ok: false };
			}
			if (plan.items.length === 0) {
				return { left: [...paths], ok: false };
			}
			const result = await apply(plan.items, mode);
			const { done } = result;
			const label = transferDoneLabel(mode, done.length, destination);
			const action =
				mode === "move" && done.length > 0
					? { label: "Undo", onClick: () => undo(done) }
					: undefined;
			const left = leftPaths(result);
			if (left.length === 0) {
				toast.success(label, { action });
				return { left, ok: true };
			}
			const [failed, verb] =
				mode === "move" ? ["Move failed", "moved"] : ["Copy failed", "copied"];
			toast.error(
				done.length > 0 ? `${label}, ${left.length} not ${verb}` : failed,
				{
					action,
					description: transferProblem(result),
					duration: PROBLEM_TOAST_MS,
				}
			);
			return { left, ok: false };
		},
		[apply, undo]
	);
}
