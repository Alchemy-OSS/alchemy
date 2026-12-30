import type { FileEntry } from "@alchemy/shared/protocol";

import { FULL_LISTING } from "./files-ops";

type EntryKind = Pick<FileEntry, "linkTo" | "type">;

/** A folder, or a link to one inside the server's files. */
export function leadsToFolder(entry: EntryKind): boolean {
	return entry.type === "directory" || entry.linkTo === "directory";
}

/** A file, or a link to one inside the server's files. */
export function leadsToFile(entry: EntryKind): boolean {
	return entry.type === "file" || entry.linkTo === "file";
}

/**
 * What a typed path opens, given its folder's list. A path missing from a
 * cut list may still be there: the editor says what it finds.
 */
export function pathTarget(
	entries: readonly Pick<FileEntry, "editable" | "linkTo" | "path" | "type">[],
	path: string
): "editor" | "folder" | "missing" | "row" {
	const entry = entries.find((item) => item.path === path);
	if (!entry) {
		return entries.length >= FULL_LISTING ? "editor" : "missing";
	}
	if (leadsToFolder(entry)) {
		return "folder";
	}
	return entry.editable ? "editor" : "row";
}

/** Said under a list the agent cut off; null for a whole one. */
export function listingNote(count: number): string | null {
	return count >= FULL_LISTING
		? `This folder has more items: only ${FULL_LISTING.toLocaleString("en-US")} are shown. Search to find the others.`
		: null;
}
