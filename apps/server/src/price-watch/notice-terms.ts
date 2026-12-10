import type { PriceNoticeLine } from "@alchemy/db/models/price-notice.model";
import { planPricesIn } from "@alchemy/shared/location-prices";
import {
	getPlan,
	LocationIdSchema,
	type PlanPrices,
} from "@alchemy/shared/plans";
import { formatPrice, priceLabel } from "@alchemy/shared/price-book";

import { escapeHtml } from "../lib/email";
import type { BookChange } from "./store";

/** The parts of a price change a notice reads (a stored change or a book diff). */
export type NoticeChange = Pick<
	BookChange,
	"field" | "id" | "kind" | "newCents" | "oldCents"
>;

/**
 * The terms of a price notice to an existing customer, pure: which of a
 * version's price changes the subscription pays, the renewal the new
 * price applies from, and the email.
 */

/** Days of notice before a new price applies to an existing subscription (EU). */
export const NOTICE_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
/** Renewals more than this many months out are not computed (a bad period end). */
const MAX_RENEWALS = 24;

/** `date` plus `months` calendar months (UTC), clamped to the month's last day. */
export function addMonthsUtc(date: Date, months: number): Date {
	const target = new Date(date.getTime());
	const day = target.getUTCDate();
	target.setUTCDate(1);
	target.setUTCMonth(target.getUTCMonth() + months);
	const lastDay = new Date(
		Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
	).getUTCDate();
	target.setUTCDate(Math.min(day, lastDay));
	return target;
}

/**
 * The first monthly renewal at least {@link NOTICE_DAYS} days after the
 * notice: the next period end, or a later one.
 */
export function effectiveRenewal(periodEnd: Date, noticeAt: Date): Date {
	const earliest = noticeAt.getTime() + NOTICE_DAYS * DAY_MS;
	for (let months = 0; months <= MAX_RENEWALS; months += 1) {
		const renewal = addMonthsUtc(periodEnd, months);
		if (renewal.getTime() >= earliest) {
			return renewal;
		}
	}
	throw new Error(
		`No renewal within ${MAX_RENEWALS} months of ${periodEnd.toISOString()}`
	);
}

/** Price fields each billing mode charges an existing subscription. */
const FIELDS_BY_MODE: Record<"subscription" | "usage", readonly string[]> = {
	subscription: ["priceMonthlyCents"],
	usage: ["priceHourlyCents", "priceHibernatedHourlyCents"],
};

/**
 * A plan price change as the server's location pays it: the book holds
 * the Europe base, other locations pay base × Hetzner's ratio
 * (`planPricesIn`). Add-on prices are the same everywhere.
 */
function centsIn(
	change: NoticeChange,
	cents: number,
	location: string | undefined
): number {
	const plan = change.kind === "plan" ? getPlan(change.id) : undefined;
	const where = LocationIdSchema.safeParse(location);
	if (!(plan && where.success && change.field in plan)) {
		return cents;
	}
	const field = change.field as keyof PlanPrices;
	return planPricesIn({ ...plan, [field]: cents }, where.data)[field];
}

/**
 * The lines of a version's changes a subscription pays: its plan's (or
 * add-on's) fields of its billing mode, at the prices of the server's
 * location. A usage plan subscription also meters the add-ons that are on
 * (`addonsOn`).
 */
export function noticeLines(
	changes: readonly NoticeChange[],
	subscription: {
		addonsOn: readonly string[];
		location?: string;
		mode: "subscription" | "usage";
		productKey: string;
	}
): PriceNoticeLine[] {
	const [kind, id] = subscription.productKey.split(":");
	const fields = FIELDS_BY_MODE[subscription.mode];
	const pays = (change: NoticeChange) => {
		if (!fields.includes(change.field)) {
			return false;
		}
		if (change.kind === kind && change.id === id) {
			return true;
		}
		return (
			subscription.mode === "usage" &&
			kind === "plan" &&
			change.kind === "addon" &&
			subscription.addonsOn.includes(change.id)
		);
	};
	return (
		changes
			.filter(pays)
			.map((change) => ({
				field: change.field,
				kind: change.kind,
				label: priceLabel(change.kind, change.id, change.field),
				newCents: centsIn(change, change.newCents, subscription.location),
				oldCents: centsIn(change, change.oldCents, subscription.location),
			}))
			// A base change can round to the same price in another location.
			.filter((line) => line.newCents !== line.oldCents)
	);
}

/**
 * A later notice of the same subscription keeps what the customer pays
 * today as the old price (the earlier notice never applied).
 */
export function mergeWithOpenNotice(
	lines: readonly PriceNoticeLine[],
	open: readonly PriceNoticeLine[]
): PriceNoticeLine[] {
	const merged = new Map(open.map((line) => [line.label, { ...line }]));
	for (const line of lines) {
		const previous = merged.get(line.label);
		merged.set(line.label, {
			...line,
			oldCents: previous ? previous.oldCents : line.oldCents,
		});
	}
	return [...merged.values()];
}

const DATE = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	month: "long",
	timeZone: "UTC",
	year: "numeric",
});

/** The notice email (plain words; no technical terms). */
export function noticeEmail(input: {
	brand: string;
	effectiveAt: Date;
	lines: readonly PriceNoticeLine[];
	serverName: string;
	settingsUrl: string;
}): { html: string; subject: string; text: string } {
	const date = DATE.format(input.effectiveAt);
	const rows = input.lines.map(
		(line) =>
			`${line.label}: ${formatPrice(line.oldCents, line.kind, line.field)} now, ${formatPrice(line.newCents, line.kind, line.field)} from ${date}`
	);
	const intro = `Our data center provider raised what it charges us, so the price of your server "${input.serverName}" goes up from ${date}, the first renewal at least ${NOTICE_DAYS} days from today. Until then you keep paying today's price.`;
	const outro =
		"Your server keeps running exactly as it does now. If you would rather change the plan or stop the server, you can do that any time before then in the server settings.";
	return {
		html: `<p>${escapeHtml(intro)}</p><ul>${rows.map((row) => `<li>${escapeHtml(row)}</li>`).join("")}</ul><p>${escapeHtml(outro)}</p><p><a href="${escapeHtml(input.settingsUrl)}">Open the server settings</a></p><p>${escapeHtml(input.brand)}</p>`,
		subject: `Price change for your server "${input.serverName}" from ${date}`,
		text: `${intro}\n\n${rows.join("\n")}\n\n${outro}\n\nServer settings: ${input.settingsUrl}\n\n${input.brand}`,
	};
}
