import type { FileEntry } from "@alchemy/shared/protocol";

import { ApiRequestError } from "@/lib/api-request";
import { errorMessage } from "@/lib/errors";
import { leadsToFolder } from "@/lib/panel/files-open";
import { formatBytes } from "@/lib/panel/format";

const UNSUPPORTED_CODES = new Set([
	"too_large",
	"unsupported",
	"invalid_params",
]);

/** What the editor shows instead of a file it cannot open. */
export function FallbackView({
	icon,
	title,
	description,
	action,
}: {
	icon: React.ReactNode;
	title: string;
	description: string;
	action?: React.ReactNode;
}) {
	return (
		<div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
			<div className="text-muted-foreground [&_svg]:size-5">{icon}</div>
			<h3 className="font-medium text-sm">{title}</h3>
			<p className="max-w-md text-muted-foreground text-sm">{description}</p>
			{action}
		</div>
	);
}

type EditorView =
	| "directory"
	| "unsupported"
	| "not-found"
	| "error"
	| "loading"
	| "ready";

/** Which view a path gets, from its listing entry and the read. */
export function classify(
	entry: FileEntry | undefined,
	error: unknown,
	ready: boolean
): EditorView {
	if (entry && leadsToFolder(entry)) {
		return "directory";
	}
	if (entry !== undefined && !entry.editable) {
		return "unsupported";
	}
	if (ready) {
		return "ready";
	}
	if (error instanceof ApiRequestError) {
		if (error.status === 404 || error.code === "not_found") {
			return "not-found";
		}
		if (
			UNSUPPORTED_CODES.has(error.code) ||
			error.status === 413 ||
			error.status === 415
		) {
			return "unsupported";
		}
	}
	return error ? "error" : "loading";
}

/** Why a file does not open; the agent's own reason when it gave one (not UTF-8). */
export function unsupportedText(
	entry: FileEntry | undefined,
	error: unknown
): string {
	if (error instanceof ApiRequestError && error.code === "unsupported") {
		return errorMessage(error);
	}
	return `This file${entry ? ` (${formatBytes(entry.size)})` : ""} is binary or too large to edit in the browser. Download it to inspect it locally.`;
}
