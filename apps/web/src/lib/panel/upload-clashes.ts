import type { FileEntry } from "@alchemy/shared/protocol";

import { ApiRequestError } from "@/lib/api-request";

import { isEmptyDirMarker, type PendingUpload } from "./dropped-files";
import { FULL_LISTING } from "./files-ops";
import { basename, dirname, joinPath, pathSegments } from "./paths";

/** Which files an upload or a download from a URL would replace. */

type ListFolder = (
	dir: string
) => Promise<{ entries: readonly Pick<FileEntry, "name" | "type">[] }>;
type EntryTypes = ReadonlyMap<string, FileEntry["type"]>;

/** What is in a folder by name; a folder that does not exist holds nothing. */
async function entryTypes(dir: string, list: ListFolder): Promise<EntryTypes> {
	try {
		const { entries } = await list(dir);
		return new Map(entries.map((entry) => [entry.name, entry.type]));
	} catch (error) {
		if (
			error instanceof ApiRequestError &&
			error.status === 404 &&
			error.code !== "server_not_found"
		) {
			return new Map();
		}
		throw error;
	}
}

/** A folder in the way is not replaced: the upload itself is refused. */
function isReplaced(type: FileEntry["type"] | undefined): boolean {
	return type !== undefined && type !== "directory";
}

function groupBy<T>(
	items: Iterable<T>,
	keyOf: (item: T) => string
): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const key = keyOf(item);
		const group = groups.get(key);
		if (group) {
			group.push(item);
		} else {
			groups.set(key, [item]);
		}
	}
	return groups;
}

/**
 * The uploads into `baseDir` whose file is already there. Folders are listed
 * from the top down, and only the ones that exist. Throws when a folder
 * cannot be listed.
 */
export async function findUploadClashes(
	uploads: readonly PendingUpload[],
	baseDir: string,
	list: ListFolder
): Promise<PendingUpload[]> {
	const files = uploads.filter((upload) => !isEmptyDirMarker(upload));
	if (files.length === 0) {
		return [];
	}
	const filesIn = groupBy(files, (upload) => joinPath(upload.relativeDir));
	const folders = new Set(
		[...filesIn.keys()].flatMap((folder) =>
			pathSegments(folder).map((segment) => segment.path)
		)
	);
	const foldersIn = groupBy(folders, dirname);
	const clashes: PendingUpload[] = [];
	const open = [""];
	for (const folder of open) {
		// biome-ignore lint/performance/noAwaitInLoops: a folder is only listed when its parent has it.
		const types = await entryTypes(joinPath(baseDir, folder), list);
		clashes.push(
			...(filesIn.get(folder) ?? []).filter((upload) =>
				isReplaced(types.get(upload.file.name))
			)
		);
		open.push(
			...(foldersIn.get(folder) ?? []).filter((child) => {
				const type = types.get(basename(child));
				return type === undefined
					? types.size >= FULL_LISTING
					: type !== "file";
			})
		);
	}
	return clashes;
}

const UNSAFE_NAME = /[^a-zA-Z0-9._-]+/g;
const LEADING_DOTS = /^\.+/;

/** The name the agent gives a file pulled from `url` (apps/agent/src/fs.ts). */
export function fileNameFromUrl(url: string): string {
	try {
		const last = decodeURIComponent(
			new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? ""
		);
		const cleaned = last.replace(UNSAFE_NAME, "_").replace(LEADING_DOTS, "");
		return cleaned.slice(0, 200) || "download";
	} catch {
		return "download";
	}
}

/**
 * The file that a pull of `url` into `dir` would replace, or null. Without a
 * `name`, and when `name` is a folder, the file is named after the URL.
 */
export async function findPullClash(
	{ dir, name, url }: { dir: string; name: string; url: string },
	list: ListFolder
): Promise<string | null> {
	const ownName = fileNameFromUrl(url);
	const wanted = name || ownName;
	const type = (await entryTypes(dir, list)).get(wanted);
	if (name && type === "directory") {
		const inside = joinPath(dir, name);
		const nested = (await entryTypes(inside, list)).get(ownName);
		return isReplaced(nested) ? joinPath(inside, ownName) : null;
	}
	return isReplaced(type) ? joinPath(dir, wanted) : null;
}
