import { toast } from "sonner";

import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";

import { downloadProblem } from "./files-ops";
import { basename, dirname } from "./paths";

/** Gap between the downloads that one click starts. */
const STAGGER_MS = 400;
/** The browser has taken over the download long before this. */
const FRAME_LIFETIME_MS = 2 * 60_000;

/**
 * Whether the frame shows a page. A file that downloads never does; an
 * error answer does, and it may be one that the browser hides from us.
 */
function showsPage(frame: HTMLIFrameElement): boolean {
	return frame.contentDocument?.URL !== "about:blank";
}

/**
 * Starts a download without leaving the page. Each one gets its own hidden
 * frame: an error answer stays in there and becomes a message, and
 * downloads that start together do not cancel each other.
 */
export function startDownload(url: string, name: string): void {
	const frame = document.createElement("iframe");
	frame.hidden = true;
	frame.src = url;
	frame.addEventListener("load", () => {
		if (showsPage(frame)) {
			toast.error(`Could not download ${name}. Try again in a moment.`);
		}
	});
	document.body.append(frame);
	window.setTimeout(() => frame.remove(), FRAME_LIFETIME_MS);
}

/** Starts the files that can be downloaded and tells why others cannot. */
export async function downloadFiles(
	serverId: string,
	paths: readonly string[]
): Promise<void> {
	const ready: string[] = [];
	try {
		const folders = [...new Set(paths.map(dirname))];
		const listings = await Promise.all(
			folders.map((folder) => api.files.list(serverId, folder))
		);
		const entries = listings.flatMap((listing) => listing.entries);
		for (const path of paths) {
			const problem = downloadProblem(entries, path);
			if (problem === null) {
				ready.push(path);
			} else {
				toast.error(`Could not download ${basename(path)}: ${problem}`);
			}
		}
	} catch (error) {
		toast.error(`Download failed: ${errorMessage(error)}`);
		return;
	}
	for (const [index, path] of ready.entries()) {
		window.setTimeout(
			() =>
				startDownload(api.files.downloadUrl(serverId, path), basename(path)),
			index * STAGGER_MS
		);
	}
}
