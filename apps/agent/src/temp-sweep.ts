import type { Dirent } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import { join } from "node:path";
import { DAY_MS } from "@alchemy/shared/time";
import { INTERNAL_MARKERS } from "./paths";

/** Marker in temp upload file names: `<target>.alchemy-upload-<id>`. */
export const UPLOAD_TEMP_MARKER = ".alchemy-upload-";
/**
 * Age at which the temp files and folders of other work (downloads by
 * address, saves, copies, extractions, world imports) are left over: no
 * such work runs for a day.
 */
const LEFTOVER_MAX_AGE_MS = DAY_MS;
const LEFTOVER_MARKERS = INTERNAL_MARKERS.filter(
	(marker) => marker !== UPLOAD_TEMP_MARKER
);
const SWEEP_MAX_DEPTH = 32;
const SWEEP_MAX_ENTRIES = 500_000;
const SWEEP_YIELD_EVERY = 1000;

const yieldToLoop = () =>
	new Promise<void>((resolve) => {
		setImmediate(resolve);
	});

export interface TempEntry {
	/** A temp upload file, or what other work left behind. */
	kind: "leftover" | "upload";
	path: string;
}

/** What the sweep does with an entry: yield it, enter it, or pass it by. */
function sweepKind(entry: Dirent): TempEntry["kind"] | "folder" | null {
	const folder = entry.isDirectory();
	if (!(folder || entry.isFile())) {
		return null;
	}
	if (LEFTOVER_MARKERS.some((marker) => entry.name.includes(marker))) {
		return "leftover";
	}
	if (folder) {
		return "folder";
	}
	return entry.name.includes(UPLOAD_TEMP_MARKER) ? "upload" : null;
}

/**
 * Yield every temp upload file under `root` and every temp file or folder
 * of other work. Symlinks are never followed and temp folders not entered;
 * at most {@link SWEEP_MAX_DEPTH} levels and {@link SWEEP_MAX_ENTRIES}
 * entries are visited, yielding to the event loop every
 * {@link SWEEP_YIELD_EVERY} entries.
 */
export async function* walkTemps(root: string): AsyncGenerator<TempEntry> {
	const stack: { depth: number; dir: string }[] = [{ depth: 0, dir: root }];
	let seen = 0;
	while (stack.length > 0 && seen <= SWEEP_MAX_ENTRIES) {
		const { depth, dir } = stack.pop() as { depth: number; dir: string };
		const handle = await opendir(dir).catch(() => null);
		if (!handle) {
			continue;
		}
		for await (const entry of handle) {
			seen += 1;
			if (seen > SWEEP_MAX_ENTRIES) {
				break;
			}
			if (seen % SWEEP_YIELD_EVERY === 0) {
				await yieldToLoop();
			}
			const path = join(dir, entry.name);
			const kind = sweepKind(entry);
			if (kind === "leftover" || kind === "upload") {
				yield { kind, path };
			} else if (kind === "folder" && depth < SWEEP_MAX_DEPTH) {
				stack.push({ depth: depth + 1, dir: path });
			}
		}
	}
}

/** Whether nothing touched the entry for so long that its work is over. */
export async function isStaleTemp(
	entry: TempEntry,
	now: number,
	uploadMaxAgeMs: number
): Promise<boolean> {
	try {
		const st = await lstat(entry.path);
		if (entry.kind === "upload") {
			return st.isFile() && now - st.mtimeMs > uploadMaxAgeMs;
		}
		// Copies and extracted files carry the time of their source.
		const changedAt = Math.max(st.mtimeMs, st.ctimeMs);
		return now - changedAt > LEFTOVER_MAX_AGE_MS;
	} catch {
		// Vanished meanwhile.
		return false;
	}
}
