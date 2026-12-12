import { STATIC_IP_ADDON } from "./addons";
import { formatCents } from "./plans";

/**
 * Money review #5: servers created before the Static IP add-on (v5) kept a
 * Floating IP for free. That ends, but only after their owner was told: one
 * email per owner, and this many days after it was sent (the date is stored
 * per server) usage billing bills it at the add-on's current price, while
 * subscription billing, which cannot carry an add-on, turns it off.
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

const NOTICE_INTRO =
	"Your servers below were created before the Static IP add-on existed, so they kept a static IP address for free:";

/**
 * Plain-words subject and body of the notice. Usage billing meters the
 * address from `startsAt` on. Subscription billing cannot carry an add-on
 * (add-ons are a line on the server's usage bill, see `plan-billing.ts` in
 * the API server), so there the free address ends on that day instead.
 */
/** The add-on's price in words, as the usage-billing notice states it. */
export function staticIpPriceText(): string {
	return `${STATIC_IP_ADDON.priceHourlyCents} cents per hour (at most ${formatCents(STATIC_IP_ADDON.priceMonthlyCents)} a month)`;
}

export function staticIpNoticeText(input: StaticIpNoticeInput): {
	subject: string;
	text: string;
} {
	const day = input.startsAt.toISOString().slice(0, 10);
	const names = input.serverNames.map((name) => `- ${name}`).join("\n");
	if (input.mode === "usage") {
		const price = staticIpPriceText();
		return {
			subject: `Your static IP address will cost ${price} from ${day}`,
			text: [
				NOTICE_INTRO,
				names,
				`From ${day} (UTC) it is billed at ${price} with the rest of your usage. Nothing changes on your side. If you do not need a static address, turn it off under Settings, Static IP and nothing is billed.`,
				`Server settings: ${input.settingsUrl}`,
			].join("\n\n"),
		};
	}
	return {
		subject: `Your free static IP address ends on ${day}`,
		text: [
			NOTICE_INTRO,
			names,
			`On ${day} (UTC) the free static address ends. The Static IP add-on is billed by the running hour, which a monthly subscription cannot carry, so from that day each of these servers gets a new address every time it wakes, and wake-on-connect turns off. Nothing is charged for it.`,
			`Server settings: ${input.settingsUrl}`,
		].join("\n\n"),
	};
}
