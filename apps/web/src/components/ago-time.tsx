"use client";

import { useSyncExternalStore } from "react";

import {
	agoClockNow,
	formatAgoAt,
	subscribeAgoClock,
} from "@/lib/panel/ago-clock";
import { useFormatDateTime } from "@/lib/viewer-time-zone";

const clockNow = () => agoClockNow();

/** "3 minutes ago" as plain text that stays true while the page is open. */
export function Ago({ at }: { at: number | string }) {
	const clock = useSyncExternalStore(subscribeAgoClock, clockNow, clockNow);
	return formatAgoAt(at, clock);
}

/** The same, with the full date in the reader's zone on hover. */
export function AgoTime({ at }: { at: string }) {
	const formatDateTime = useFormatDateTime();
	return (
		<time dateTime={at} title={formatDateTime(at)}>
			<Ago at={at} />
		</time>
	);
}
