import { EUR_TO_USD_BUFFERED } from "@alchemy/shared/economics";
import { currentPriceBook } from "@alchemy/shared/price-book";
import type {
	PriceBookVersionDto,
	PriceWatchAdmin,
	PriceWatchSummary,
} from "@alchemy/shared/price-watch/dto";
import { fxAboveBuffer } from "@alchemy/shared/price-watch/fx";
import {
	priceItems,
	snapshotZoneEconomicsFor,
} from "@alchemy/shared/price-watch/items";
import { problemText } from "@alchemy/shared/price-watch/lines";

import type { NoticeStore } from "./notice-store";
import type { BookRecord, PriceWatchStore } from "./store";

/**
 * The operator view of the price watch (`GET /api/admin/price-watch`):
 * every item's cost, price and margin, what is paused, the FX rate, the
 * price book versions with their Polar and notice state. Before the first
 * run (or where the watch does not apply) the items come from the
 * committed cost snapshot at the live book.
 */

/** Versions listed in the view, newest first. */
const VERSIONS_SHOWN = 20;

function versionDto(record: BookRecord): PriceBookVersionDto {
	return {
		book: record.book,
		changes: record.changes.map((change) => ({
			field: change.field,
			id: change.id,
			kind: change.kind,
			newCents: change.newCents,
			oldCents: change.oldCents,
		})),
		noticesSent: record.noticesSent,
		polar: {
			attempts: record.polar.attempts,
			lastError: record.polar.lastError,
			status: record.polar.status,
			syncedAt: record.polar.syncedAt
				? new Date(record.polar.syncedAt).toISOString()
				: null,
		},
	};
}

export async function priceWatchAdmin(
	deps: { notices: NoticeStore; store: PriceWatchStore },
	summary: PriceWatchSummary
): Promise<PriceWatchAdmin> {
	const [latest, versions, pending, notices] = await Promise.all([
		deps.store.latestSnapshot(),
		deps.store.books(VERSIONS_SHOWN),
		deps.store.pendingBook(),
		deps.notices.counts(),
	]);
	const book = currentPriceBook();
	const items =
		latest?.items ?? priceItems(snapshotZoneEconomicsFor(book), book);
	const paused = new Set(latest?.paused ?? []);
	const live = latest?.fx.live ?? null;
	return {
		acceptedAt: latest?.state.acceptedAt
			? new Date(latest.state.acceptedAt).toISOString()
			: null,
		fetchError: latest?.fetchError ?? null,
		fx: {
			aboveBuffer: fxAboveBuffer(live),
			buffered: EUR_TO_USD_BUFFERED,
			date: latest?.fx.date ?? null,
			error: latest?.fx.error ?? null,
			live,
			used: latest?.fx.used ?? EUR_TO_USD_BUFFERED,
		},
		items: items.map((item) => ({ ...item, paused: paused.has(item.unit) })),
		notices,
		pending: pending ? versionDto(pending) : null,
		problems: (latest?.problems ?? []).map(problemText),
		summary,
		versions: versions.map(versionDto),
	};
}
