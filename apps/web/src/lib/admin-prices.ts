import { MIN_SELLABLE_MARGIN } from "@alchemy/shared/economics";
import { PRICE_ZONES, type PriceZoneId } from "@alchemy/shared/plans";
import { formatPrice, priceLabel } from "@alchemy/shared/price-book";
import type {
	PriceWatchItem,
	PriceWatchStatusDto,
} from "@alchemy/shared/price-watch/dto";

/** Operator price page helpers (`/admin/prices`). */

const COST_DECIMALS = 4;
/** Margin points above the floor shown as "close to the floor". */
const NEAR_FLOOR_BAND = 0.05;

/** "Spark plan, per month · Europe" or "Static IP + wake-on-connect, per month". */
export function priceItemLabel(
	item: Pick<PriceWatchItem, "field" | "id" | "kind" | "zone">
): string {
	const label = priceLabel(item.kind, item.id, item.field);
	const zone = item.zone ? PRICE_ZONES[item.zone as PriceZoneId] : undefined;
	return zone ? `${label} · ${zone.name}` : label;
}

/** A cost in dollars to a hundredth of a cent ("$8.1234"). */
export function formatCost(cents: number): string {
	return `$${(cents / 100).toFixed(COST_DECIMALS)}`;
}

export function formatItemPrice(item: PriceWatchItem): string {
	return formatPrice(item.priceCents, item.kind, item.field);
}

export function formatMargin(margin: number): string {
	return `${(margin * 100).toFixed(1)}%`;
}

export type MarginTone = "danger" | "warning" | "default";

/**
 * Below the item's floor: danger; within 5 points above it: warning. The
 * floor is the item's own (2% for a monthly cap since pricing v3), else
 * the 10% gross floor (items stored before floors were reported).
 */
export function marginTone(
	margin: number,
	floor: number = MIN_SELLABLE_MARGIN
): MarginTone {
	if (margin < floor) {
		return "danger";
	}
	return margin < floor + NEAR_FLOOR_BAND ? "warning" : "default";
}

/** Paused items first, then the lowest margin first; retired plans last. */
export function sortPriceItems(
	items: readonly PriceWatchItem[]
): PriceWatchItem[] {
	return items.toSorted(
		(a, b) =>
			Number(b.sellable) - Number(a.sellable) ||
			Number(b.paused) - Number(a.paused) ||
			a.margin - b.margin
	);
}

const STATUS_TEXT: Record<PriceWatchStatusDto, string> = {
	below_floor:
		"Some plans are below the margin floor at live Azure prices; nothing was changed",
	fetch_failed: "Last fetch failed; the last good prices are in use",
	not_applicable: "Not applicable here (no real Hetzner billing)",
	not_run: "Not run yet",
	ok: "All prices above the margin floor",
	paused: "Some items are paused for new sales",
	stale: "Price data is older than 24 hours",
	suspect: "Hetzner's prices look wrong; nothing was repriced",
};

export function priceWatchStatusText(status: PriceWatchStatusDto): string {
	return STATUS_TEXT[status];
}

/** "Spark plan, per month: $29.99 to $31.99". */
export function formatPriceChange(change: {
	field: string;
	id: string;
	kind: "plan" | "addon";
	newCents: number;
	oldCents: number;
}): string {
	const { field, id, kind } = change;
	return `${priceLabel(kind, id, field)}: ${formatPrice(change.oldCents, kind, field)} to ${formatPrice(change.newCents, kind, field)}`;
}
