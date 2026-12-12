import type { EmailTransport } from "../lib/email";
import { errorMessage } from "../lib/logger";
import type { NoticeRecord, NoticeStore } from "./notice-store";
import {
	addMonthsUtc,
	effectiveRenewal,
	mergeWithOpenNotice,
	type NoticeChange,
	noticeEmail,
	noticeLines,
} from "./notice-terms";
import type { PolarCatalogApi } from "./polar-sync";
import { POLAR_WRITE_OFF } from "./polar-write";
import { alertsAtAttempt, retryDue } from "./retry";
import type { SubscriptionDirectory } from "./subscribers";

/**
 * Price notices to existing customers, with no human step:
 *
 * 1. When a price book version goes live in Polar, every subscription
 *    that pays one of its raised prices gets a pending notice (a still
 *    unsent older notice of the same subscription is folded in).
 * 2. The owner is emailed the old and new price and the date: the first
 *    renewal at least 30 days later. Until then the old price stays.
 * 3. Once the billing period that ends on that renewal has started, the
 *    subscription is moved to the product's current price from its next
 *    period (Polar `next_period`), so the new price starts on that date.
 * 4. After the date the notice is applied.
 *
 * A subscription that ended, or moved to another product, cancels its
 * notice. Without an email transport nothing is sent and nothing is
 * applied: a price never rises without the notice. With Polar writes off
 * (`PRICE_WATCH_POLAR_WRITE`, Security PW2) step 3 is held: the customer
 * keeps the old price until an operator turns them on.
 */

export interface NoticeDeps {
	/** Activity entry on the server (customers see it in the panel). */
	activity: (entry: {
		message: string;
		metadata: Record<string, unknown>;
		serverId: string;
		type: string;
	}) => Promise<void>;
	brand: string;
	email: EmailTransport | null;
	notices: NoticeStore;
	polar: Pick<
		PolarCatalogApi,
		"moveToCurrentPrice" | "subscriptionPeriodEnd"
	> | null;
	/** False while `PRICE_WATCH_POLAR_WRITE` is off = no subscription is moved. */
	polarWrite: boolean;
	/** Polar product id of `plan:<id>` / `addon:<id>` (null: not mapped). */
	productId: (productKey: string) => string | null;
	subscriptions: SubscriptionDirectory;
	webUrl: string;
}

export interface NoticeRunResult {
	applied: number;
	canceled: number;
	/** Failures worth an operator alert (first one, then 4th, 16th, ...). */
	failures: string[];
	/** Moves that started to wait at this run because Polar writes are off. */
	held: number;
	scheduled: number;
	sent: number;
}

/**
 * Pending notices for every subscription that pays one of `changes` (the
 * new version against the live one before it). Returns how many
 * subscriptions get a notice.
 */
export async function createNotices(
	deps: Pick<NoticeDeps, "notices" | "subscriptions">,
	version: { changes: readonly NoticeChange[]; version: number },
	now: Date
): Promise<number> {
	let created = 0;
	for (const ref of await deps.subscriptions.all()) {
		const lines = noticeLines(version.changes, ref);
		if (lines.length === 0) {
			continue;
		}
		const open = await deps.notices.open(ref.subscriptionId);
		const inserted = await deps.notices.insert(
			{
				bookVersion: version.version,
				lines: mergeWithOpenNotice(
					lines,
					open.flatMap((notice) => notice.lines)
				),
				productKey: ref.productKey,
				serverId: ref.serverId,
				subscriptionId: ref.subscriptionId,
				userId: ref.userId,
			},
			now
		);
		if (!inserted) {
			continue;
		}
		created += 1;
		for (const notice of open) {
			await deps.notices.update(notice.id, { status: "superseded" });
		}
	}
	return created;
}

type Step = "applied" | "canceled" | "held" | "scheduled" | "sent" | null;

async function sendNotice(
	deps: NoticeDeps,
	notice: NoticeRecord,
	ref: { currentPeriodEnd: Date | null; serverName: string },
	now: Date
): Promise<Step> {
	if (!deps.email) {
		throw new Error(
			"Email is not configured (USESEND_API_KEY or RESEND_API_KEY, EMAIL_FROM)"
		);
	}
	const to = (await deps.subscriptions.owners([notice.userId])).get(
		notice.userId
	);
	if (!to) {
		throw new Error(
			`The owner of server ${notice.serverId} has no email address`
		);
	}
	const periodEnd =
		ref.currentPeriodEnd ??
		(await deps.polar?.subscriptionPeriodEnd(notice.subscriptionId)) ??
		null;
	if (!periodEnd) {
		throw new Error(
			`The billing period of subscription ${notice.subscriptionId} is unknown`
		);
	}
	const effectiveAt = effectiveRenewal(periodEnd, now);
	const message = await noticeEmail({
		brand: deps.brand,
		effectiveAt,
		lines: notice.lines,
		serverName: ref.serverName,
		settingsUrl: `${deps.webUrl}/servers/${notice.serverId}/settings`,
		webUrl: deps.webUrl,
	});
	if (!(await deps.email.send({ ...message, to }))) {
		throw new Error("The notice email was not accepted");
	}
	await deps.notices.update(notice.id, {
		attemptedAt: now,
		attempts: 0,
		effectiveAt,
		lastError: null,
		noticeAt: now,
		status: "notified",
	});
	await deps.activity({
		message: message.subject,
		metadata: {
			bookVersion: notice.bookVersion,
			effectiveAt: effectiveAt.toISOString(),
			lines: notice.lines,
		},
		serverId: notice.serverId,
		type: "billing.price_notice",
	});
	return "sent";
}

async function moveSubscription(
	deps: NoticeDeps,
	notice: NoticeRecord & { effectiveAt: Date },
	now: Date
): Promise<Step> {
	// The billing period that ends on the effective renewal has not started.
	if (now < addMonthsUtc(notice.effectiveAt, -1)) {
		return null;
	}
	if (!deps.polarWrite) {
		if (notice.lastError === POLAR_WRITE_OFF) {
			return null;
		}
		await deps.notices.update(notice.id, { lastError: POLAR_WRITE_OFF });
		return "held";
	}
	const productId = deps.productId(notice.productKey);
	if (!(deps.polar && productId)) {
		throw new Error(`No Polar product for ${notice.productKey}`);
	}
	await deps.polar.moveToCurrentPrice(notice.subscriptionId, productId);
	await deps.notices.update(notice.id, {
		attemptedAt: now,
		attempts: 0,
		lastError: null,
		status: "scheduled",
	});
	return "scheduled";
}

async function advance(
	deps: NoticeDeps,
	notice: NoticeRecord,
	now: Date
): Promise<Step> {
	const ref = await deps.subscriptions.find(notice.subscriptionId);
	if (!ref || ref.productKey !== notice.productKey) {
		await deps.notices.update(notice.id, { status: "canceled" });
		return "canceled";
	}
	if (notice.status === "pending") {
		return await sendNotice(deps, notice, ref, now);
	}
	if (!notice.effectiveAt) {
		throw new Error(`Notice ${notice.id} has no effective date`);
	}
	if (notice.status === "notified") {
		return await moveSubscription(
			deps,
			{ ...notice, effectiveAt: notice.effectiveAt },
			now
		);
	}
	if (notice.status === "scheduled" && notice.effectiveAt <= now) {
		await deps.notices.update(notice.id, { status: "applied" });
		return "applied";
	}
	return null;
}

/** Move every due notice one step (emails, Polar moves, applied dates). */
export async function processNotices(
	deps: NoticeDeps,
	now: Date
): Promise<NoticeRunResult> {
	const result: NoticeRunResult = {
		applied: 0,
		canceled: 0,
		failures: [],
		held: 0,
		scheduled: 0,
		sent: 0,
	};
	for (const notice of await deps.notices.due(now)) {
		if (!retryDue(notice.attempts, notice.attemptedAt, now)) {
			continue;
		}
		try {
			const step = await advance(deps, notice, now);
			if (step) {
				result[step] += 1;
			}
		} catch (error) {
			const attempts = notice.attempts + 1;
			const message = errorMessage(error);
			await deps.notices.update(notice.id, {
				attemptedAt: now,
				attempts,
				lastError: message,
			});
			if (alertsAtAttempt(attempts)) {
				result.failures.push(
					`Price notice of server ${notice.serverId} (${notice.status}, attempt ${attempts}): ${message}`
				);
			}
		}
	}
	return result;
}
