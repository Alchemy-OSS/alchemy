import {
	type FastDlDto,
	type FastDlSkipReason,
	fastDlGame,
} from "@alchemy/shared/fastdl";
import { isReleased } from "@alchemy/shared/release";

import { request } from "@/lib/api-request";
import { formatBytes } from "@/lib/panel/format";
import { queryKeys } from "@/lib/query-keys";

/** API calls, copy and small rules of the "Fast downloads" card (issue #81). */

/** How often the card asks again while files are copied. */
const SYNC_POLL_MS = 3000;
/** Skipped files shown by name on the card. */
export const SKIPPED_SHOWN = 5;

export const fastDlKey = (id: string) =>
	[...queryKeys.server(id), "fastdl"] as const;

export const fastDlApi = {
	get: (id: string) => request<FastDlDto>("GET", `/servers/${id}/fastdl`),
	set: (id: string, enabled: boolean) =>
		request<FastDlDto>("PUT", `/servers/${id}/fastdl`, { enabled }),
	sync: (id: string) =>
		request<FastDlDto>("POST", `/servers/${id}/fastdl/sync`),
};

/** Whether the panel offers FastDL for this game; never before its release. */
export const fastDlOffered = (gameId: string): boolean =>
	isReleased("fastdl") && fastDlGame(gameId) !== null;

/** Whether the card has something its owner can use or read. */
export const fastDlVisible = (dto: FastDlDto): boolean =>
	dto.enabled || dto.unavailable === null || dto.unavailable === "trial";

/** Ask again soon while files are copied; not at all otherwise. */
export const fastDlPollMs = (dto: FastDlDto | undefined): number | false =>
	dto?.state === "syncing" ? SYNC_POLL_MS : false;

const files = (count: number): string =>
	`${count} ${count === 1 ? "file" : "files"}`;

/** One sentence on where the copies are. `formatTime` shows a time in the viewer's zone. */
export function fastDlStatusText(
	dto: FastDlDto,
	formatTime: (value: string | null) => string
): string {
	switch (dto.state) {
		case "error":
			return dto.lastError ?? "The files could not be copied.";
		case "off":
			return "Players download custom files from the game server itself, which is slow.";
		case "syncing":
			return dto.fileCount > 0
				? `Copying new and changed files. ${files(dto.fileCount)} ready so far.`
				: "Copying your files. You can leave this page.";
		case "waiting":
			return "The files are copied when the server is online.";
		default:
			return dto.fileCount === 0
				? "No custom files found yet. Upload maps in the Files tab and they are copied on their own."
				: `${files(dto.fileCount)} ready, ${formatBytes(dto.storedBytes)} to download. Last checked ${formatTime(dto.lastSyncAt)}.`;
	}
}

/** Why a file is not published, in plain words. */
export function skipReasonText(
	reason: FastDlSkipReason,
	limits: FastDlDto["limits"]
): string {
	switch (reason) {
		case "changed":
			return "it changed while it was copied, so it is tried again";
		case "content":
			return "its content is not what its name says";
		case "limit":
			return `over the limit of ${limits.maxFiles} files or ${formatBytes(limits.maxTotalBytes)} for one server`;
		case "link":
			return "it is a link to another place";
		case "name":
			return "its name has characters a web address cannot use";
		default:
			return `larger than ${formatBytes(limits.maxFileBytes)}`;
	}
}
