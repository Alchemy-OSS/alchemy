/** Dates and money as emails print them: "6 December 2026", "US$12.00". */

const DATE_OPTIONS: Intl.DateTimeFormatOptions = {
	day: "numeric",
	month: "long",
	year: "numeric",
};

/** "6 December 2026" in `timeZone` (UTC by default). */
export function formatDate(date: Date, timeZone = "UTC"): string {
	return new Intl.DateTimeFormat("en-GB", { ...DATE_OPTIONS, timeZone }).format(
		date
	);
}

/** "6 December 2026, 14:05 UTC" in `timeZone` (UTC by default). */
export function formatDateTime(date: Date, timeZone = "UTC"): string {
	const time = new Intl.DateTimeFormat("en-GB", {
		hour: "2-digit",
		hourCycle: "h23",
		minute: "2-digit",
		timeZone,
		timeZoneName: "short",
	}).format(date);
	return `${formatDate(date, timeZone)}, ${time}`;
}

/** An amount in minor units (cents) in `currency` (ISO 4217, e.g. "usd"). */
export function formatMoney(amountCents: number, currency: string): string {
	return new Intl.NumberFormat("en-US", {
		currency: currency.toUpperCase(),
		style: "currency",
	}).format(amountCents / 100);
}

/** "1 day", "7 days". */
export function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "5 minutes", "1 hour", "24 hours", "7 days" from minutes. */
export function formatDuration(minutes: number): string {
	const MINUTES_PER_HOUR = 60;
	const HOURS_PER_DAY = 24;
	if (minutes < MINUTES_PER_HOUR || minutes % MINUTES_PER_HOUR !== 0) {
		return plural(minutes, "minute");
	}
	const hours = minutes / MINUTES_PER_HOUR;
	if (hours <= 2 * HOURS_PER_DAY || hours % HOURS_PER_DAY !== 0) {
		return plural(hours, "hour");
	}
	return plural(hours / HOURS_PER_DAY, "day");
}

const MASK_KEEP = 2;

/** "sa***@gmail.com": enough to recognise an address, not to read it. */
export function maskEmail(address: string): string {
	const at = address.lastIndexOf("@");
	if (at <= 0) {
		return "***";
	}
	const local = address.slice(0, at);
	return `${local.slice(0, Math.min(MASK_KEEP, local.length - 1))}***${address.slice(at)}`;
}
