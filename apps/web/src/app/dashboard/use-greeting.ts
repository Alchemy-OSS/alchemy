import { useEffect, useState } from "react";

/** "Good morning, Sam", by the visitor's own clock; null before it is known. */
export function useGreeting(name: string | undefined): string | null {
	const [hour, setHour] = useState<number | null>(null);
	// The server does not know the visitor's time zone: read the clock in the browser.
	useEffect(() => setHour(new Date().getHours()), []);
	if (!name || hour === null) {
		return null;
	}
	const [first] = name.split(" ");
	if (hour < 5 || hour >= 18) {
		return `Good evening, ${first}`;
	}
	return hour < 12 ? `Good morning, ${first}` : `Good afternoon, ${first}`;
}
