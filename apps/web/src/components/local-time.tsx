"use client";

import { useSyncExternalStore } from "react";

import { formatDateTime } from "@/lib/panel/format";
import {
	TIME_ZONE_CHOICE_KEY,
	useViewerTimeZone,
} from "@/lib/viewer-time-zone";

/**
 * Runs as the page is parsed, before the time beside it is painted: the
 * server does not know the reader's zone, so it sends UTC and this puts the
 * reader's own time there. Same format as `formatDateTime`.
 */
const LOCALIZE = `(function(){var t=document.currentScript.previousElementSibling,d=new Date(t.getAttribute("datetime"));function f(z){t.textContent=new Intl.DateTimeFormat("en",{dateStyle:"medium",timeStyle:"short",timeZone:z}).format(d)}try{f(localStorage.getItem(${JSON.stringify(TIME_ZONE_CHOICE_KEY)})||undefined)}catch(e){f()}})()`;

const never = () => () => undefined;
const inBrowser = (): boolean => false;
const onServer = (): boolean => true;

/**
 * A date and time in a page the server renders, in the reader's zone from
 * the first paint. A reader without scripts sees it in UTC, and it says so.
 */
export function LocalTime({ iso }: { iso: string }) {
	const timeZone = useViewerTimeZone();
	const fromServer = useSyncExternalStore(never, inBrowser, onServer);
	const time = formatDateTime(iso, timeZone);
	const text = fromServer ? `${time} UTC` : time;
	return (
		<>
			<time dateTime={iso} suppressHydrationWarning>
				{text}
			</time>
			{fromServer ? (
				<script
					// biome-ignore lint/security/noDangerouslySetInnerHtml: a constant of this file, nothing from the page goes in.
					dangerouslySetInnerHTML={{ __html: LOCALIZE }}
				/>
			) : null}
		</>
	);
}
