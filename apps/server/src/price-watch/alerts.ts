import {
	EUR_TO_USD_BUFFERED,
	MIN_MONTHLY_CAP_MARGIN,
	MIN_SELLABLE_MARGIN,
} from "@alchemy/shared/economics";
import { PRICE_ZONES, type PriceZoneId } from "@alchemy/shared/plans";
import { formatPrice, priceLabel } from "@alchemy/shared/price-book";
import type { Evaluation } from "@alchemy/shared/price-watch/evaluate";
import type { PriceItem } from "@alchemy/shared/price-watch/items";
import { problemText } from "@alchemy/shared/price-watch/lines";
import type { PriceChange } from "@alchemy/shared/price-watch/reprice";

import type { OpsEvent } from "../services/platform-watchdog";
import { POLAR_WRITE_OFF, PRICE_WATCH_POLAR_WRITE_ENV } from "./polar-write";
import { countByUnit, type SubscriptionRef, unitsOf } from "./subscribers";

/**
 * The operator alerts of the price watch, pure: each names the item, its
 * old and new cost, our price, the margin, and which existing
 * subscriptions now earn below the floor, so the owner can act on it.
 * Sent through `sendOpsEvent` (ADMIN_EMAILS and OPS_ALERT_WEBHOOK_URL).
 */

/** Servers listed per unit in an alert (the rest are counted). */
const LISTED_SERVERS = 10;
const COST_DECIMALS = 4;

const percent = (margin: number) => `${(margin * 100).toFixed(1)}%`;
const cost = (cents: number) => `$${(cents / 100).toFixed(COST_DECIMALS)}`;

/** "Spark plan, per month in Europe" or "Static IP, per month". */
export function itemLabel(
	item: Pick<PriceItem, "field" | "id" | "kind"> & { zone: string | null }
): string {
	const label = priceLabel(item.kind, item.id, item.field);
	const zone = item.zone ? PRICE_ZONES[item.zone as PriceZoneId] : null;
	return zone ? `${label} in ${zone.name}` : label;
}

/** One item row: label, cost (and the old cost), price, margin. */
export function itemRow(item: PriceItem, oldCostCents?: number): string {
	const was =
		oldCostCents === undefined || oldCostCents === item.costCents
			? ""
			: ` (was ${cost(oldCostCents)})`;
	return `- ${itemLabel(item)}: cost ${cost(item.costCents)}${was}, price ${formatPrice(item.priceCents, item.kind, item.field)}, margin ${percent(item.margin)}`;
}

/** Existing subscriptions of units with an item below the margin floor. */
export function losingSubscriptions(
	items: readonly PriceItem[],
	refs: readonly SubscriptionRef[]
): string {
	const losing = new Set(
		items
			.filter((item) => item.sellable && item.margin < item.floor)
			.map((item) => item.unit)
	);
	if (losing.size === 0) {
		return "No existing subscription earns below the margin floor.";
	}
	const counts = countByUnit(refs);
	const rows = [...losing].sort().map((unit) => {
		const servers = refs
			.filter((ref) => unitsOf(ref).includes(unit))
			.map((ref) => ref.serverId);
		const count = counts.get(unit) ?? 0;
		const unique = [...new Set(servers)];
		const listed = unique.slice(0, LISTED_SERVERS);
		const more =
			unique.length > listed.length
				? ` and ${unique.length - listed.length} more`
				: "";
		return count === 0
			? `- ${unit}: no subscriptions`
			: `- ${unit}: ${count} subscription(s), servers ${listed.join(", ")}${more}`;
	});
	return `Existing subscriptions now earning below the margin floor (${percent(MIN_SELLABLE_MARGIN)} gross, ${percent(MIN_MONTHLY_CAP_MARGIN)} after fees for a monthly cap; they keep their price until a notice applies):\n${rows.join("\n")}`;
}

/** Items whose cost moved against the previous run, with the old cost. */
function movedItems(
	items: readonly PriceItem[],
	previous: ReadonlyMap<string, PriceItem>
): string[] {
	return items.flatMap((item) => {
		const before = previous.get(item.key);
		return before && Math.abs(before.costCents - item.costCents) > 1e-9
			? [itemRow(item, before.costCents)]
			: [];
	});
}

function unitRows(items: readonly PriceItem[], units: readonly string[]) {
	return items
		.filter((item) => units.includes(item.unit))
		.map((item) => itemRow(item));
}

/** "Spark plan, per month: $29.99 to $31.99 (margin was 8.1%, now at least 40.0%)". */
export function priceChangeRow(change: PriceChange): string {
	return `- ${priceLabel(change.kind, change.id, change.field)}: ${formatPrice(change.oldCents, change.kind, change.field)} to ${formatPrice(change.newCents, change.kind, change.field)} (margin was ${percent(change.marginBefore)}, target ${percent(change.targetMargin)})`;
}

export interface RunAlertInput {
	at: Date;
	evaluation: Evaluation;
	/** Items of the previous run, by key (old costs). */
	previousItems: ReadonlyMap<string, PriceItem>;
	/** The previous run's status (a suspect set is alerted once). */
	previousStatus: string | null;
	/** The reprice this run published, and whether it is live already. */
	published: { changes: PriceChange[]; live: boolean; version: number } | null;
	refs: readonly SubscriptionRef[];
}

/** The alerts of one price watch run (empty when nothing is worth one). */
export function runAlerts(input: RunAlertInput): OpsEvent[] {
	const { evaluation, refs } = input;
	const stamp = input.at.toISOString();
	const losing = losingSubscriptions(evaluation.items, refs);
	const events: OpsEvent[] = [];
	if (evaluation.changes.length > 0) {
		const rises = evaluation.changes.filter(
			(change) =>
				change.oldAmount !== null &&
				change.newAmount !== null &&
				change.newAmount > change.oldAmount
		).length;
		const currency = evaluation.state.accepted?.currency ?? "EUR";
		const lines = evaluation.changes.map(
			(change) =>
				`- ${change.line}: ${change.oldAmount ?? "new"} to ${change.newAmount ?? "gone"} ${currency}`
		);
		const moved = movedItems(evaluation.items, input.previousItems);
		events.push({
			key: `price_watch:lines:${stamp}`,
			message: [
				`Hetzner changed ${evaluation.changes.length} price line(s) (${rises} rise(s)):`,
				...lines,
				moved.length > 0 ? `Items whose cost moved:\n${moved.join("\n")}` : "",
				rises < evaluation.changes.length
					? "Cost decreases never lower our prices automatically."
					: "",
				losing,
			]
				.filter(Boolean)
				.join("\n\n"),
			title: "Hetzner price change",
		});
	}
	if (evaluation.problems.length > 0 && input.previousStatus !== "suspect") {
		events.push({
			key: `price_watch:suspect:${stamp}`,
			message: [
				"The fetched Hetzner prices look wrong, so nothing was repriced and the last good prices stay in use:",
				evaluation.problems
					.map((problem) => `- ${problemText(problem)}`)
					.join("\n"),
				`Sales of the items it touches are paused until a trusted price list arrives (${evaluation.guardUnits.join(", ") || "none"}). If the new prices are real, accept them on the operator price page.`,
			].join("\n\n"),
			title: "Hetzner prices look wrong: not repriced",
		});
	}
	if (evaluation.newlyPaused.length > 0) {
		events.push({
			key: `price_watch:paused:${stamp}`,
			message: [
				`New sales are paused for ${evaluation.newlyPaused.join(", ")}. Running servers and existing subscriptions keep working.`,
				unitRows(evaluation.items, evaluation.newlyPaused).join("\n"),
				losing,
			].join("\n\n"),
			title: `Sales paused: ${evaluation.newlyPaused.join(", ")}`,
		});
	}
	if (evaluation.resumed.length > 0) {
		events.push({
			key: `price_watch:resumed:${stamp}`,
			message: [
				`Sales resumed for ${evaluation.resumed.join(", ")}: the margin is back above the floor plus the 2 point band.`,
				unitRows(evaluation.items, evaluation.resumed).join("\n"),
			].join("\n\n"),
			title: `Sales resumed: ${evaluation.resumed.join(", ")}`,
		});
	}
	if (evaluation.fx.crossedBuffer) {
		events.push({
			key: `price_watch:fx:${stamp}`,
			message: `The ECB rate is ${evaluation.fx.live} USD per EUR (${evaluation.fx.date}), above the buffered ${EUR_TO_USD_BUFFERED}: the buffer no longer covers the euro. Costs are now converted at ${evaluation.fx.used}.\n\n${losing}`,
			title: "Euro above the FX buffer",
		});
	}
	if (evaluation.staleAlert) {
		events.push({
			key: `price_watch:stale:${stamp}`,
			message: `No good Hetzner price data since ${evaluation.staleSince.toISOString()} (more than 24 hours). The last good prices stay in use; nothing is paused or repriced because of a failed fetch.\n\nLast error: ${evaluation.fetchError ?? "none (the data could not be trusted)"}${evaluation.fx.error ? `\nECB: ${evaluation.fx.error}` : ""}`,
			title: "Price data older than 24 hours",
		});
	}
	if (input.published) {
		const { changes, live, version } = input.published;
		events.push({
			key: `price_watch:repriced:${version}`,
			message: [
				`Price book version ${version} raises ${changes.length} price(s) to restore their margins:`,
				changes.map(priceChangeRow).join("\n"),
				live
					? "The new prices are live for new purchases now."
					: "New purchases get them as soon as Polar has them; until then the affected items stay paused if they are below the floor.",
				"Existing customers are emailed a notice and pay the new price from their first renewal at least 30 days later.",
			].join("\n\n"),
			title: `Prices raised (price book version ${version})`,
		});
	}
	return events;
}

/** A version is live in Polar and its notices were created. */
export function liveAlert(
	version: number,
	changes: number,
	notified: number
): OpsEvent {
	return {
		key: `price_watch:live:${version}`,
		message: `Price book version ${version} (${changes} price change(s)) is live: new purchases pay it now. ${notified} existing subscription(s) get an email notice; their new price starts at their first renewal at least 30 days from the email.`,
		title: `Price book version ${version} is live; ${notified} customer(s) notified`,
	};
}

/** A repriced version waits: Polar writes are off (Security PW2). */
export function heldVersionAlert(version: number): OpsEvent {
	return {
		key: `price_watch:polar_write_off:version:${version}`,
		message: `Price book version ${version} was not sent to Polar. ${POLAR_WRITE_OFF}.

New purchases keep the old prices and items below the margin floor stay paused. The version goes live at the first check after ${PRICE_WATCH_POLAR_WRITE_ENV} is set to 1.`,
		title: `Price book version ${version} waits: Polar writes are off`,
	};
}

/** Subscriptions whose move to the new price waits: Polar writes are off. */
export function heldMovesAlert(held: number, at: Date): OpsEvent {
	return {
		key: `price_watch:polar_write_off:moves:${at.toISOString()}`,
		message: `${held} subscription(s) reached the billing period of their price notice and were not moved to the new price. ${POLAR_WRITE_OFF}.

These customers keep the old price. Each is moved at the first check after ${PRICE_WATCH_POLAR_WRITE_ENV} is set to 1, from its next billing period.`,
		title: `${held} price notice(s) wait: Polar writes are off`,
	};
}

/** Sellable items without a Polar product while Polar writes are off. */
export function unmappedProductsAlert(keys: readonly string[]): OpsEvent {
	return {
		key: "price_watch:polar_write_off:unmapped",
		message: `These items on sale have no Polar product id: ${keys.join(", ")}.

Their checkout is refused. ${POLAR_WRITE_OFF}, so the missing products are not created: create them in Polar and add their ids to POLAR_PRODUCTS.`,
		title: `${keys.length} item(s) on sale have no Polar product`,
	};
}

/** A Polar sync or notice step keeps failing. */
export function failureAlert(
	key: string,
	title: string,
	message: string
): OpsEvent {
	return { key: `price_watch:${key}`, message, title };
}
