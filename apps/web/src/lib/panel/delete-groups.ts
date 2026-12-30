import { FILE_ACTION_MAX_PATHS } from "@alchemy/shared/file-limits";

import { sendWithWaits } from "./rate-limit";

export interface DeleteResult {
	done: string[];
	/** Why it stopped; null when everything was deleted. */
	error: unknown;
	left: string[];
}

/**
 * Deletes any number of paths: the API takes a limited number at a time, so
 * they go in groups, one after the other. Stops at the first group that
 * fails.
 */
export async function deleteInGroups(
	paths: readonly string[],
	remove: (group: string[]) => Promise<unknown>,
	size = FILE_ACTION_MAX_PATHS
): Promise<DeleteResult> {
	for (let start = 0; start < paths.length; start += size) {
		const group = paths.slice(start, start + size);
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one group after the other on purpose.
			await sendWithWaits(() => remove(group));
		} catch (error) {
			return { done: paths.slice(0, start), error, left: paths.slice(start) };
		}
	}
	return { done: [...paths], error: null, left: [] };
}
