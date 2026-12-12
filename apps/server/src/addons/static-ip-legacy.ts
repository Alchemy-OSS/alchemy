import { renderStaticIpNotice } from "@alchemy/email/templates/static-ip-notice";
import {
	legacyStaticIpBillingStartsAt,
	STATIC_IP_NOTICE_DAYS,
	staticIpNoticeText,
	staticIpPriceText,
} from "@alchemy/shared/static-ip-notice";

import { serverBrand } from "../lib/brand";
import { addressed, type EmailTransport, emailBrand } from "../lib/email";
import { createLogger, errorMessage } from "../lib/logger";
import type { ActivityInput } from "../services/activity";

const log = createLogger("addons.static-ip-legacy");

const DAY_MS = 24 * 60 * 60_000;

/** Activity of the notice and of the end of a free Floating IP. */
export const STATIC_IP_NOTICE_ACTIVITY = "billing.static_ip_notice";
export const STATIC_IP_LAPSED_ACTIVITY = "server.static_ip_disabled";

/**
 * Money review #5: servers created before the Static IP add-on (v5) kept
 * their Floating IP for free. Each owner gets one email; 30 days later
 * the Floating IP is billed at the add-on's current price:
 *
 * - usage billing meters it from that day on (`legacyStaticIpBilled` in
 *   the add-on's meter rule), nothing else to do;
 * - subscription billing cannot carry an add-on (no add-on has a checkout
 *   of its own, see `plan-billing.ts`), so that day the free Floating IP
 *   is turned off like a lapsed add-on (its address may change on each
 *   wake). A server with an add-on subscription bought earlier keeps it.
 */

/** A pre-v5 server not told yet. */
export interface LegacyServer {
	id: string;
	name: string;
}

/** The pre-v5 servers of one owner. */
export interface LegacyOwner {
	servers: LegacyServer[];
	userId: string;
}

/** Storage of the notice sweep (Mongo in production, a fake in unit tests). */
export interface LegacyStaticIpStore {
	/** Records the notice date on servers not told yet; returns those claimed. */
	claimNotice: (serverIds: readonly string[], at: Date) => Promise<string[]>;
	/**
	 * Subscription billing: pre-v5 servers told on or before `noticeBefore`
	 * without an add-on subscription of their own.
	 */
	listUnbought: (noticeBefore: Date) => Promise<LegacyServer[]>;
	/** Pre-v5 servers billed by `mode` whose owner was not told, per owner. */
	listUnnoticed: () => Promise<LegacyOwner[]>;
	ownerEmail: (userId: string) => Promise<string | null>;
	/** Undoes `claimNotice` (the email could not be sent; retried next run). */
	releaseNotice: (serverIds: readonly string[], at: Date) => Promise<void>;
}

export interface LegacyStaticIpDeps {
	activity: (input: ActivityInput) => Promise<void>;
	email: Pick<EmailTransport, "send"> | null;
	/** The platform's billing mode (servers billed otherwise are not touched). */
	mode: "subscription" | "usage";
	store: LegacyStaticIpStore;
	/** Turns the add-on off and applies it; false when it changed meanwhile. */
	turnOff: (serverId: string) => Promise<boolean>;
	webUrl: string;
}

export interface LegacyStaticIpResult {
	noticed: number;
	turnedOff: number;
}

/** The maintenance chore: notices first, then the free Floating IPs that end. */
export async function runLegacyStaticIp(
	deps: LegacyStaticIpDeps,
	now = new Date()
): Promise<LegacyStaticIpResult> {
	const result: LegacyStaticIpResult = { noticed: 0, turnedOff: 0 };
	for (const owner of await deps.store.listUnnoticed()) {
		try {
			result.noticed += await noticeOwner(deps, owner, now);
		} catch (error) {
			log.error("static ip notice failed", {
				error: errorMessage(error),
				userId: owner.userId,
			});
		}
	}
	if (deps.mode !== "subscription") {
		return result;
	}
	const noticeBefore = new Date(now.getTime() - STATIC_IP_NOTICE_DAYS * DAY_MS);
	for (const server of await deps.store.listUnbought(noticeBefore)) {
		if (await deps.turnOff(server.id)) {
			await deps.activity({
				message:
					"The free static IP ended: a monthly subscription cannot carry the Static IP add-on. The address may change on every wake",
				serverId: server.id,
				type: STATIC_IP_LAPSED_ACTIVITY,
			});
			result.turnedOff += 1;
		}
	}
	return result;
}

/**
 * One email to the owner, then the notice date on each server. Without a
 * mail transport or an address nothing is recorded, so billing never
 * starts before the owner was told.
 */
async function noticeOwner(
	deps: LegacyStaticIpDeps,
	owner: LegacyOwner,
	now: Date
): Promise<number> {
	const to = await deps.store.ownerEmail(owner.userId);
	if (!(deps.email && to)) {
		log.warn("static ip notice not sent: no email transport or address", {
			userId: owner.userId,
		});
		return 0;
	}
	const claimed = await deps.store.claimNotice(
		owner.servers.map((server) => server.id),
		now
	);
	if (claimed.length === 0) {
		return 0;
	}
	const startsAt = legacyStaticIpBillingStartsAt(now);
	const notice = {
		mode: deps.mode,
		serverNames: owner.servers
			.filter((server) => claimed.includes(server.id))
			.map((server) => server.name),
		settingsUrl: `${deps.webUrl}/servers`,
		startsAt,
	};
	// The activity keeps the shared subject; the email says the same.
	const { subject } = staticIpNoticeText(notice);
	try {
		const rendered = await renderStaticIpNotice({
			...notice,
			brand: emailBrand(serverBrand(), deps.webUrl),
			priceText: staticIpPriceText(),
		});
		await deps.email.send(addressed(rendered, to));
	} catch (error) {
		await deps.store.releaseNotice(claimed, now);
		throw error;
	}
	for (const serverId of claimed) {
		await deps.activity({
			message: subject,
			metadata: { billingStartsAt: startsAt.toISOString() },
			serverId,
			type: STATIC_IP_NOTICE_ACTIVITY,
		});
	}
	return claimed.length;
}
