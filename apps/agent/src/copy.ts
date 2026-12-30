import { dirname, join } from "node:path";
import { ARCHIVE_FREE_DISK_RATIO } from "@alchemy/shared/protocol";
import { formatBytes, freeBytes } from "./archive-scan";
import { AgentError } from "./errors";
import type { OwnerScope } from "./owned-ops";
import { randomId } from "./util";

/**
 * Copy `from` to `to` (absolute, already checked paths) as the file owner.
 * A copy that would not fit on the disk is refused before anything is
 * written, and the copy gets its name only when it is complete, so one that
 * fails half way leaves nothing behind.
 */
export async function copyPath(
	scope: OwnerScope,
	from: string,
	to: string,
	free: (path: string) => Promise<number> = freeBytes
): Promise<void> {
	const [needed] = await scope.runOps([{ op: "treeBytes", path: from }]);
	const available = await free(scope.root).catch(
		() => Number.POSITIVE_INFINITY
	);
	if (Number(needed) > available * ARCHIVE_FREE_DISK_RATIO) {
		throw new AgentError(
			"disk_full",
			`Not enough free disk space for this copy (${formatBytes(available)} free, ${formatBytes(Number(needed))} needed); delete files first`
		);
	}
	const parent = dirname(to);
	await scope.runOps([
		{ op: "mkdirp", path: parent },
		{ from, op: "copy", temp: join(parent, `.alchemy-tmp-${randomId()}`), to },
	]);
}
