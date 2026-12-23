"use client";

import { formatAgo } from "@/lib/panel/format";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

/** "3 minutes ago", with the full date in the reader's zone on hover. */
export function AgoTime({ at }: { at: string }) {
	const formatDateTime = useFormatDateTime();
	return (
		<time dateTime={at} title={formatDateTime(at)}>
			{formatAgo(at)}
		</time>
	);
}
