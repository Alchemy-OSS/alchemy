import { useEffect, useState } from "react";

/**
 * "Good morning, Sam", by the visitor's own clock, or "Good morning" on an
 * account without a name. Null before the account and the clock are known.
 */
export function useGreeting(name: string | undefined): string | null {
	const [hour, setHour] = useState<number | null>(null);
	// The server does not know the visitor's time zone: read the clock in the browser.
	useEffect(() => setHour(new Date().getHours()), []);
	if (name === undefined || hour === null) {
		return null;
	}
	const [first] = name.trim().split(" ");
	const to = first ? `, ${first}` : "";
	if (hour < 5 || hour >= 18) {
		return `Good evening${to}`;
	}
	return hour < 12 ? `Good morning${to}` : `Good afternoon${to}`;
}
