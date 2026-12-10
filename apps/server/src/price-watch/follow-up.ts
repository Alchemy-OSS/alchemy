import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	type PriceBook,
	priceBookDiff,
	SEED_PRICE_BOOK,
} from "@alchemy/shared/price-book";
import { errorMessage } from "../lib/logger";
import type { OpsEvent } from "../services/platform-watchdog";
import {
	failureAlert,
	heldMovesAlert,
	heldVersionAlert,
	liveAlert,
	unmappedProductsAlert,
} from "./alerts";
import type { NoticeStore } from "./notice-store";
import { createNotices, type NoticeDeps, processNotices } from "./notices";
import {
	addProductIds,
	type PolarCatalogSpec,
	polarCatalogFor,
	productOnSale,
	productSlug,
} from "./polar-catalog";
import {
	type CatalogIds,
	type PolarCatalogApi,
	syncPolarCatalog,
} from "./polar-sync";
import { POLAR_WRITE_OFF } from "./polar-write";
import { alertsAtAttempt, retryDue } from "./retry";
import type { BookRecord, PriceWatchStore } from "./store";
import type { SubscriptionDirectory } from "./subscribers";

/**
 * The price watch's steps after a run, each retried at the next check
 * until it succeeds: bring Polar in line with a new price book version,
 * create the notices of a version that went live, and move every notice
 * one step (emails, Polar moves, applied dates).
 *
 * Security PW2: every step that writes Polar runs only with
 * `polar.write` (`PRICE_WATCH_POLAR_WRITE=1`). Without it the step is
 * held: recorded once, alerted once, and nothing is sent to Polar.
 */

/** Polar as the price watch reaches it. */
export interface PriceWatchPolar {
	/** Already gated by `gatePolarWrites` where it comes from the SDK. */
	api: PolarCatalogApi;
	ids: CatalogIds;
	/** False while `PRICE_WATCH_POLAR_WRITE` is off = read Polar, never write it. */
	write: boolean;
}

export interface FollowUpDeps {
	alert: (event: OpsEvent) => Promise<void>;
	billingMode: BillingMode;
	/** What notices need besides the stores (email, activity, brand, links). */
	noticeSender: Pick<NoticeDeps, "activity" | "brand" | "email" | "webUrl">;
	notices: NoticeStore;
	/** Polar (null: billing off, or no access token). */
	polar: PriceWatchPolar | null;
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

/** Polar writes are off: alert the products on sale that have no Polar id. */
async function reportUnmappedProducts(
	deps: FollowUpDeps,
	polar: PriceWatchPolar,
	spec: PolarCatalogSpec
): Promise<void> {
	const stored = await polar.ids.all();
	const unmapped = spec.products
		.filter(
			(product) =>
				productOnSale(product.key) &&
				!(deps.products[product.slug] || stored.has(product.key))
		)
		.map((product) => product.key);
	if (unmapped.length > 0) {
		await deps.alert(unmappedProductsAlert(unmapped));
	}
}

/**
 * Create the Polar products and meters of `book` that do not exist yet
 * (Polar has no Alchemy products before the first start). Prices of
 * existing products are left alone: they only change with a new version.
 * With Polar writes off nothing is created; missing products are alerted.
 */
export async function ensurePolarCatalog(
	deps: FollowUpDeps,
	book: PriceBook
): Promise<void> {
	const { polar } = deps;
	if (!(polar && polarNeeded(deps))) {
		return;
	}
	const spec = polarCatalogFor(book, deps.billingMode);
	if (!polar.write) {
		await reportUnmappedProducts(deps, polar, spec);
		return;
	}
	const result = await syncPolarCatalog(spec, {
		api: polar.api,
		createOnly: true,
		ids: polar.ids,
		products: deps.products,
	});
	addProductIds(deps.products, Object.entries(result.productIds));
}

/** Polar writes are off: record the wait on the version and alert it once. */
async function holdPendingVersion(
	deps: FollowUpDeps,
	pending: BookRecord
): Promise<void> {
	if (pending.polar.lastError === POLAR_WRITE_OFF) {
		return;
	}
	const { version } = pending.book;
	await deps.store.updateBook(version, {
		polar: { ...pending.polar, lastError: POLAR_WRITE_OFF },
	});
	await deps.alert(heldVersionAlert(version));
}

/**
 * Sync the pending version to Polar when its retry is due. Returns its
 * version once it is live; null when there is none, it is not due, Polar
 * writes are off (it stays pending), or the sync failed (recorded,
 * alerted at the 1st, 4th, 16th... failure).
 */
export async function syncPendingVersion(
	deps: FollowUpDeps,
	now: Date
): Promise<number | null> {
	const pending = await deps.store.pendingBook();
	if (!(pending && deps.polar)) {
		return null;
	}
	if (!deps.polar.write) {
		await holdPendingVersion(deps, pending);
		return null;
	}
	if (!retryDue(pending.polar.attempts, pending.polar.attemptedAt, now)) {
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
			polarWrite: deps.polar?.write ?? false,
			productId: (key) => {
				const slug = productSlug(key);
				return slug ? (deps.products[slug] ?? null) : null;
			},
			subscriptions: deps.subscriptions,
		},
		now
	);
	if (result.held > 0) {
		await deps.alert(heldMovesAlert(result.held, now));
	}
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
