import { STATIC_IP_ADDON } from "./addons";
import { formatCents } from "./plans";

/**
 * Money review #5: servers created before the Static IP add-on (v5) kept a
 * Floating IP for free. They are billed at the add-on's current price, but
 * only after their owner was told: one email per owner, and billing starts
 * this many days after it was sent (the date is stored per server).
 */
export const STATIC_IP_NOTICE_DAYS = 30;

const DAY_MS = 24 * 60 * 60_000;

/** What the rule reads of a server. */
export interface LegacyStaticIpServer {
	billing?: { staticIpNoticeAt?: Date | null } | null;
	/** Absent (or null) on servers created before v5. */
	staticIp?: boolean | null;
	trial?: { active?: boolean | null } | null;
}

/** A server from before the add-on that still has its free Floating IP. */
export function isLegacyStaticIp(server: LegacyStaticIpServer): boolean {
	return (
		(server.staticIp === undefined || server.staticIp === null) &&
		server.trial?.active !== true
	);
}

/** When billing of a pre-v5 Floating IP starts, after the notice. */
export function legacyStaticIpBillingStartsAt(noticeAt: Date): Date {
	return new Date(noticeAt.getTime() + STATIC_IP_NOTICE_DAYS * DAY_MS);
}

/** Whether a pre-v5 Floating IP is billed now (its notice period is over). */
export function legacyStaticIpBilled(
	server: LegacyStaticIpServer,
	now: Date
): boolean {
	const noticeAt = server.billing?.staticIpNoticeAt;
	return (
		isLegacyStaticIp(server) &&
		Boolean(noticeAt) &&
		now.getTime() >=
			legacyStaticIpBillingStartsAt(new Date(noticeAt as Date)).getTime()
	);
}

/** What the notice tells an owner. */
export interface StaticIpNoticeInput {
	/** How the owner's servers are billed. */
	mode: "subscription" | "usage";
	/** Names of the owner's servers with a free Floating IP. */
	serverNames: readonly string[];
	settingsUrl: string;
	startsAt: Date;
}

/** Plain-words subject and body of the notice. */
export function staticIpNoticeText(input: StaticIpNoticeInput): {
	subject: string;
	text: string;
} {
	const day = input.startsAt.toISOString().slice(0, 10);
	const names = input.serverNames.map((name) => `- ${name}`).join("\n");
	const price =
		input.mode === "usage"
			? `${STATIC_IP_ADDON.priceHourlyCents} cents per hour (at most ${formatCents(STATIC_IP_ADDON.priceMonthlyCents)} a month)`
			: `${formatCents(STATIC_IP_ADDON.priceMonthlyCents)} a month`;
	const what =
		input.mode === "usage"
			? `From ${day} (UTC) it is billed at ${price} with the rest of your usage. Nothing changes on your side.`
			: `From ${day} (UTC) it costs ${price}. To keep it, add the Static IP to each server under Settings, Static IP before that day. A server without it then gets a new address each time it wakes, and wake-on-connect turns off.`;
	return {
		subject: `Your static IP address will cost ${price} from ${day}`,
		text: [
			"Your servers below were created before the Static IP add-on existed, so they kept a static IP address for free:",
			names,
			`${what} If you do not need a static address, turn it off under Settings, Static IP and nothing is billed.`,
			`Server settings: ${input.settingsUrl}`,
		].join("\n\n"),
	};
}
