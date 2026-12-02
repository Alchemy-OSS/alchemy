import {
	type PriceBook,
	priceBookDiff,
	SEED_PRICE_BOOK,
} from "@alchemy/shared/price-book";

import type { BillingMode } from "@alchemy/shared/billing-mode";
import { errorMessage } from "../lib/logger";
import type { OpsEvent } from "../services/platform-watchdog";
import { failureAlert, liveAlert } from "./alerts";
import type { NoticeStore } from "./notice-store";
import { createNotices, type NoticeDeps, processNotices } from "./notices";
import { addProductIds, polarCatalogFor, productSlug } from "./polar-catalog";
import {
	type CatalogIds,
	type PolarCatalogApi,
	syncPolarCatalog,
} from "./polar-sync";
import { alertsAtAttempt, retryDue } from "./retry";
import type { PriceWatchStore } from "./store";
import type { SubscriptionDirectory } from "./subscribers";

/**
 * The price watch's steps after a run, each retried at the next check
 * until it succeeds: bring Polar in line with a new price book version,
 * create the notices of a version that went live, and move every notice
 * one step (emails, Polar moves, applied dates).
 */

export interface FollowUpDeps {
	alert: (event: OpsEvent) => Promise<void>;
	billingMode: BillingMode;
	/** What notices need besides the stores (email, activity, brand, links). */
	noticeSender: Pick<NoticeDeps, "activity" | "brand" | "email" | "webUrl">;
	notices: NoticeStore;
	/** Polar (null: billing off, or no access token). */
	polar: { api: PolarCatalogApi; ids: CatalogIds } | null;
	/** `POLAR_PRODUCTS`; ids the sync creates are added for slugs it lacks. */
	products: Record<string, string>;
	store: PriceWatchStore;
	subscriptions: SubscriptionDirectory;
}

/** Whether a new price book version must reach Polar before it is live. */
export function polarNeeded(
	deps: Pick<FollowUpDeps, "billingMode" | "polar">
): boolean {
	return deps.polar !== null && deps.billingMode !== "disabled";
}

/** Add the product ids stored in `polar_catalog` to `POLAR_PRODUCTS`. */
export async function loadProductIds(deps: FollowUpDeps): Promise<void> {
	if (!deps.polar) {
		return;
	}
	const ids = await deps.polar.ids.all();
	addProductIds(
		deps.products,
		[...ids].flatMap(([key, id]) => {
			const slug = productSlug(key);
			return slug ? [[slug, id] as [string, string]] : [];
		})
	);
}

/**
 * Create the Polar products and meters of `book` that do not exist yet
 * (Polar has no Alchemy products before the first start). Prices of
 * existing products are left alone: they only change with a new version.
 */
export async function ensurePolarCatalog(
	deps: FollowUpDeps,
	book: PriceBook
): Promise<void> {
	if (!(deps.polar && polarNeeded(deps))) {
		return;
	}
	const result = await syncPolarCatalog(
		polarCatalogFor(book, deps.billingMode),
		{
			api: deps.polar.api,
			createOnly: true,
			ids: deps.polar.ids,
			products: deps.products,
		}
	);
	addProductIds(deps.products, Object.entries(result.productIds));
}

/**
 * Sync the pending version to Polar when its retry is due. Returns its
 * version once it is live; null when there is none, it is not due, or
 * the sync failed (recorded, alerted at the 1st, 4th, 16th... failure).
 */
export async function syncPendingVersion(
	deps: FollowUpDeps,
	now: Date
): Promise<number | null> {
	const pending = await deps.store.pendingBook();
	if (
		!(
			pending &&
			deps.polar &&
			retryDue(pending.polar.attempts, pending.polar.attemptedAt, now)
		)
	) {
		return null;
	}
	const { version } = pending.book;
	try {
		const result = await syncPolarCatalog(
			polarCatalogFor(pending.book, deps.billingMode),
			{ api: deps.polar.api, ids: deps.polar.ids, products: deps.products }
		);
		addProductIds(deps.products, Object.entries(result.productIds));
		await deps.store.updateBook(version, {
			polar: {
				attemptedAt: now,
				attempts: pending.polar.attempts + 1,
				lastError: null,
				status: "live",
				syncedAt: now,
			},
		});
		return version;
	} catch (error) {
		const attempts = pending.polar.attempts + 1;
		const message = errorMessage(error);
		await deps.store.updateBook(version, {
			polar: {
				...pending.polar,
				attemptedAt: now,
				attempts,
				lastError: message,
			},
		});
		if (alertsAtAttempt(attempts)) {
			await deps.alert(
				failureAlert(
					`polar:${version}:${attempts}`,
					`Polar sync of price book version ${version} is failing`,
					`Attempt ${attempts} failed: ${message}\n\nNew purchases keep the old prices and items below the margin floor stay paused until Polar has the new prices. The sync retries by itself.`
				)
			);
		}
		return null;
	}
}

/**
 * Notices of every live version that has none yet: each subscription
 * paying a price that rose against the live version before it (a
 * version that went live over a pending one carries both rises).
 */
export async function createDueNotices(
	deps: FollowUpDeps,
	now: Date
): Promise<void> {
	for (const record of await deps.store.awaitingNotices()) {
		const { version } = record.book;
		const before =
			(await deps.store.liveBefore(version))?.book ?? SEED_PRICE_BOOK;
		const changes = priceBookDiff(before, record.book);
		const notified = await createNotices(
			{ notices: deps.notices, subscriptions: deps.subscriptions },
			{ changes, version },
			now
		);
		await deps.store.updateBook(version, {
			noticesCreatedAt: now,
			noticesSent: notified,
		});
		await deps.alert(liveAlert(version, changes.length, notified));
	}
}

/** Move every due notice one step; repeated failures are alerted. */
export async function advanceNotices(
	deps: FollowUpDeps,
	now: Date
): Promise<void> {
	const result = await processNotices(
		{
			...deps.noticeSender,
			notices: deps.notices,
			polar: deps.polar?.api ?? null,
			productId: (key) => {
				const slug = productSlug(key);
				return slug ? (deps.products[slug] ?? null) : null;
			},
			subscriptions: deps.subscriptions,
		},
		now
	);
	if (result.failures.length > 0) {
		await deps.alert(
			failureAlert(
				`notices:${now.toISOString()}`,
				"Price notices are failing",
				`${result.failures.join("\n")}\n\nA price never rises before its notice is sent; the steps retry by themselves.`
			)
		);
	}
}
