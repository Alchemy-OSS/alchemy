import type { GameDefinition } from "@alchemy/shared/games";
import type {
	PlanAddonQuoteLine,
	PlanAddonsDto,
	PlanAddonsInput,
	PlanAddonsQuote,
} from "@alchemy/shared/plan-addons";
import {
	formatCents,
	type Plan,
	planSupportsGame,
} from "@alchemy/shared/plans";

import { formatRate } from "@/lib/format";
import { PICKER_GAMES } from "@/lib/game-catalog";
import { queryKeys } from "@/lib/query-keys";

/**
 * Pure helpers of the plan add-ons card (extra memory, extra servers):
 * which rows show, the change an owner reviews and the plain sentence of
 * each quote line. Prices come from the API's quote, never computed here.
 */

export const planAddonsKey = (id: string) =>
	[...queryKeys.server(id), "plan-addons"] as const;

export const planAddonsQuoteKey = (id: string, input: PlanAddonsInput) =>
	[...planAddonsKey(id), "quote", input] as const;

export type PlanAddonRow = "memory" | "servers";

/**
 * Rows the card lists: an add-on the platform sells for this plan and
 * region, or one the server already has (so it can always be removed).
 */
export function visibleRows(dto: PlanAddonsDto): PlanAddonRow[] {
	const rows: PlanAddonRow[] = [];
	if (dto.extraMemory.offered !== false || dto.extraMemory.gb > 0) {
		rows.push("memory");
	}
	if (dto.extraServers.offered !== false || dto.extraServers.count > 0) {
		rows.push("servers");
	}
	return rows;
}

/**
 * Whether the card shows at all: billing sells add-ons (the catalog flag)
 * and the server either has some or is on a bill they can join.
 */
export function showPlanAddons(dto: PlanAddonsDto): boolean {
	if (dto.extraServerOf) {
		return true;
	}
	const held = dto.extraMemory.gb > 0 || dto.extraServers.count > 0;
	if (!held && dto.billing === "none") {
		return false;
	}
	return visibleRows(dto).length > 0;
}

/** The change of one row, the other add-on left as it is. */
export function rowTarget(
	dto: PlanAddonsDto,
	row: PlanAddonRow,
	quantity: number,
	removeServerIds: readonly string[] = []
): PlanAddonsInput {
	return {
		extraMemoryGb: row === "memory" ? quantity : dto.extraMemory.gb,
		extraServers: row === "servers" ? quantity : dto.extraServers.count,
		removeServerIds: row === "servers" ? [...removeServerIds] : [],
	};
}

/**
 * How many of the created extra servers a lower count deletes (the owner
 * picks which ones before the quote is asked). Buying more deletes none,
 * also when suspended servers of an unpaid add-on are left.
 */
export function serversToDelete(dto: PlanAddonsDto, target: number): number {
	return target < dto.extraServers.count
		? Math.max(0, dto.extraServers.servers.length - target)
		: 0;
}

/** Paid extra servers still to create. */
export function freeSlots(dto: PlanAddonsDto): number {
	return Math.max(0, dto.extraServers.count - dto.extraServers.servers.length);
}

/** Highest quantity the stepper offers for a row. */
export function rowMax(dto: PlanAddonsDto, row: PlanAddonRow): number {
	if (row === "memory") {
		return Math.max(dto.extraMemory.gb, dto.extraMemory.maxGb);
	}
	return Math.max(dto.extraServers.count, dto.extraServers.max);
}

/** Price of one unit of a row, as the panel prints it. */
export function unitPrice(dto: PlanAddonsDto, row: PlanAddonRow): string {
	if (row === "memory") {
		return dto.billing === "usage"
			? `${formatRate(dto.extraMemory.hourlyCentsPerGb)} per GB per running hour`
			: `${formatCents(dto.extraMemory.monthlyCentsPerGb)} per GB a month`;
	}
	return `${formatCents(dto.extraServers.monthlyCentsEach)} a month each`;
}

function quantityLabel(line: PlanAddonQuoteLine, quantity: number): string {
	if (line.addonId === "extra-memory") {
		return `${quantity} GB of extra memory`;
	}
	return `${quantity} extra server${quantity === 1 ? "" : "s"}`;
}

function dateLabel(iso: string | null, timeZone: string): string {
	if (!iso) {
		return "the end of the period";
	}
	return new Intl.DateTimeFormat("en", {
		day: "numeric",
		month: "short",
		timeZone,
		year: "numeric",
	}).format(new Date(iso));
}

/** One plain sentence per quote line ("" for a line that changes nothing). */
export function quoteLineText(
	line: PlanAddonQuoteLine,
	timeZone: string
): string {
	const before = quantityLabel(line, line.beforeQuantity);
	const after = quantityLabel(line, line.afterQuantity);
	const until = dateLabel(line.periodEnd, timeZone);
	switch (line.kind) {
		case "none":
			return "";
		case "free":
			return `${before} to ${after}. Billing is off: nothing is charged.`;
		case "hourly":
			return `${before} to ${after}, billed per running hour from now on your server's invoice.`;
		case "checkout":
			return `${after}: ${formatCents(line.dueNowCents)} now for the first month, at checkout, then ${formatCents(line.monthlyChangeCents)} a month.`;
		case "next_invoice":
			if (line.afterQuantity === 0) {
				return `${before} removed: ${formatCents(line.dueNowCents)} is left to pay for this period, on its last invoice on ${until}.`;
			}
			return line.dueNowCents >= 0
				? `${before} to ${after}: ${formatCents(line.dueNowCents)} pro rata until ${until}, added to your next invoice. Then ${formatCents(Math.abs(line.monthlyChangeCents))} a month more.`
				: `${before} to ${after}: a credit of ${formatCents(-line.dueNowCents)} for the unused days until ${until}, taken off your next invoice. Then ${formatCents(Math.abs(line.monthlyChangeCents))} a month less.`;
		case "refund":
			if (line.dueNowCents === 0) {
				return `${before} removed. Nothing is charged or refunded.`;
			}
			return `${before} removed: ${formatCents(-line.dueNowCents)} refunded for the unused days until ${until}.`;
		default:
			return "";
	}
}

/** Headline of the total the owner confirms. */
export function dueNowText(quote: PlanAddonsQuote): string {
	const atCheckout = quote.lines.some((line) => line.kind === "checkout");
	if (quote.dueNowCents > 0) {
		return atCheckout
			? `${formatCents(quote.dueNowCents)} to pay now at checkout`
			: `${formatCents(quote.dueNowCents)} pro rata charge on your next invoice`;
	}
	if (quote.dueNowCents < 0) {
		return `${formatCents(-quote.dueNowCents)} back to you for the unused days`;
	}
	if (quote.hourlyCents > 0) {
		return `Nothing now. Add-ons from now: ${formatRate(quote.hourlyCents)} per running hour`;
	}
	return "Nothing is charged for this change";
}

/** Monthly price after the change ("" with hourly billing). */
export function monthlyAfterText(quote: PlanAddonsQuote): string {
	if (quote.hourlyCents > 0) {
		return "";
	}
	return `Add-ons after the change: ${formatCents(quote.after.monthlyCents)} a month (before: ${formatCents(quote.before.monthlyCents)}).`;
}

/** Label of the confirm button. */
export function confirmLabel(quote: PlanAddonsQuote): string {
	if (quote.lines.some((line) => line.kind === "checkout")) {
		return "Continue to checkout";
	}
	if (quote.dueNowCents > 0) {
		return `Confirm: ${formatCents(quote.dueNowCents)} on next invoice`;
	}
	return "Confirm change";
}

/** Games an extra server of `plan` can run, in picker order. */
export function extraServerGames(
	plan: Plan,
	games: readonly GameDefinition[] = PICKER_GAMES
): GameDefinition[] {
	return games.filter((game) => planSupportsGame(plan, game));
}
