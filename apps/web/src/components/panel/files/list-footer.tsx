import type { FileEntry } from "@alchemy/shared/protocol";

import { listingNote } from "@/lib/panel/files-open";
import { formatBytes } from "@/lib/panel/format";

/** Count and size under the file list, and whether the list was cut off. */
export function ListFooter({ entries }: { entries: readonly FileEntry[] }) {
	const totalSize = entries.reduce(
		(sum, entry) => sum + (entry.type === "file" ? entry.size : 0),
		0
	);
	const note = listingNote(entries.length);
	return (
		<div className="space-y-1 text-muted-foreground text-xs">
			{note ? <p className="text-foreground">{note}</p> : null}
			<p>
				{entries.length} item{entries.length === 1 ? "" : "s"} ·{" "}
				{formatBytes(totalSize)} in files
				<span className="hidden sm:inline">
					{" "}
					· right-click for more actions · press ? for the keys
				</span>
			</p>
		</div>
	);
}
