import { useEffect, useState } from "react";

import { zonedDate } from "@/lib/time-zone";
import { useViewerTimeZone } from "@/lib/viewer-time-zone";

/**
 * "Good morning, Sam", by the clock times are shown in, or "Good morning" on an
 * account without a name. Null before the account and the clock are known.
 */
export function useGreeting(name: string | undefined): string | null {
	const timeZone = useViewerTimeZone();
	const [opened, setOpened] = useState<Date | null>(null);
	// The server does not know the visitor's time zone: read the clock in the browser.
	useEffect(() => setOpened(new Date()), []);
	if (name === undefined || opened === null) {
		return null;
	}
	const { hour } = zonedDate(opened, timeZone);
	const [first] = name.trim().split(" ");
	const to = first ? `, ${first}` : "";
	if (hour < 5 || hour >= 18) {
		return `Good evening${to}`;
	}
	return hour < 12 ? `Good morning${to}` : `Good afternoon${to}`;
}
