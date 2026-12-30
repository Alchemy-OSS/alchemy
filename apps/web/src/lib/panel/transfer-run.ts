import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";

import type { FileClipboard, TransferItem } from "./files-ops";
import { basename } from "./paths";
import { sendWithWaits } from "./rate-limit";

/**
 * Running a move or copy of many items: one item that cannot be done does
 * not stop the others, and what is left over can be tried again.
 */

export interface TransferResult {
	done: TransferItem[];
	/** Items the server refused; the ones after them were still tried. */
	failed: { error: unknown; item: TransferItem }[];
	/** Why the run ended early, with the items that were not done; else null. */
	stopped: { error: unknown; items: TransferItem[] } | null;
}

/** What the dialog or the clipboard still has to do. */
export interface TransferOutcome {
	left: string[];
	ok: boolean;
}

const ITEM_STATUSES = new Set([400, 404, 409]);
/** Answers with such a status that are about the whole server. */
const SERVER_CODES = new Set(["agent_outdated", "server_not_found"]);

/** Whether the error is about this item only, so the next one may work. */
function isItemError(error: unknown): boolean {
	return (
		error instanceof ApiRequestError &&
		ITEM_STATUSES.has(error.status) &&
		!SERVER_CODES.has(error.code)
	);
}

/** Sends the items one by one; "too many requests" waits and goes on. */
export async function runTransfer(
	items: readonly TransferItem[],
	send: (item: TransferItem) => Promise<unknown>,
	sleep?: (ms: number) => Promise<void>
): Promise<TransferResult> {
	const done: TransferItem[] = [];
	const failed: TransferResult["failed"] = [];
	for (const [index, item] of items.entries()) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one at a time, so the load stays predictable.
			await sendWithWaits(() => send(item), sleep);
			done.push(item);
		} catch (error) {
			if (!isItemError(error)) {
				return { done, failed, stopped: { error, items: items.slice(index) } };
			}
			failed.push({ error, item });
		}
	}
	return { done, failed, stopped: null };
}

/** The paths that were not moved or copied, to try again. */
export function leftPaths({ failed, stopped }: TransferResult): string[] {
	return [...failed.map(({ item }) => item), ...(stopped?.items ?? [])].map(
		(item) => item.from
	);
}

/** Refused items a message names before it counts the rest. */
const NAMED_FAILURES = 3;
const END_DOT = /\.$/;

function reason(item: TransferItem | undefined, error: unknown): string {
	return `${basename(item?.from ?? "")}: ${errorMessage(error).replace(END_DOT, "")}`;
}

/** "a.jar: Already exists. b.jar: Not found. 4 more did not work." */
export function transferProblem({ failed, stopped }: TransferResult): string {
	const parts = failed
		.slice(0, NAMED_FAILURES)
		.map(({ error, item }) => reason(item, error));
	if (failed.length > NAMED_FAILURES) {
		parts.push(`${failed.length - NAMED_FAILURES} more did not work`);
	}
	if (stopped) {
		parts.push(`Stopped at ${reason(stopped.items[0], stopped.error)}`);
	}
	return `${parts.join(". ")}.`;
}

/** The clipboard after a paste: a finished cut empties it, else what is left. */
export function clipboardAfterPaste(
	clipboard: FileClipboard,
	{ left, ok }: TransferOutcome
): FileClipboard | null {
	if (ok) {
		return clipboard.mode === "move" ? null : clipboard;
	}
	return { mode: clipboard.mode, paths: left };
}
