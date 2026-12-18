import {
	currentPriceBook,
	installPriceBook,
	SEED_PRICE_BOOK,
} from "@alchemy/shared/price-book";
import type { PriceWatchSummary } from "@alchemy/shared/price-watch/dto";
import {
	type Evaluation,
	evaluatePriceWatch,
	type FetchOutcome,
	type WatchState,
	WatchStateSchema,
} from "@alchemy/shared/price-watch/evaluate";
import type { FxRate } from "@alchemy/shared/price-watch/fx";
import type { PriceItem } from "@alchemy/shared/price-watch/items";
import type { Reprice } from "@alchemy/shared/price-watch/reprice";
import {
	installSalePauses,
	salePausesFromUnits,
} from "@alchemy/shared/sale-pauses";

import { createLogger, errorMessage } from "../lib/logger";
import { PlatformJob, type PlatformLease } from "../scheduler/platform-job";
import { runAlerts } from "./alerts";
import type { AzurePriceWatch } from "./azure-watch";
import {
	advanceNotices,
	createDueNotices,
	ensurePolarCatalog,
	type FollowUpDeps,
	loadProductIds,
	polarNeeded,
	syncPendingVersion,
} from "./follow-up";
import { alertsAtAttempt, retryDue } from "./retry";
import type { BookRecord, SnapshotRecord } from "./store";
import type { SubscriptionRef } from "./subscribers";

const log = createLogger("price-watch");

/** `platform_locks` id of the price watch lease. */
export const PRICE_WATCH_LOCK = "price-watch";
/** How often every instance checks (refresh, retries, notices). */
export const PRICE_WATCH_CHECK_MS = 60_000;
/** A full run (Hetzner and ECB fetch) at startup and every 6 hours. */
export const PRICE_WATCH_EVERY_MS = 6 * 60 * 60_000;

export interface PriceWatchDeps extends FollowUpDeps {
	/**
	 * The read-only Azure check (live Azure VM prices against the price
	 * book); null where it does not run. It has its own schedule and lease.
	 */
	azure?: AzurePriceWatch | null;
	fetchEcb: () => Promise<FetchOutcome<FxRate>>;
	/**
	 * `GET /v1/pricing` of the customer project; null where real Hetzner
	 * billing does not apply (the local simulator): the watch is then
	 * "not applicable" and the seed prices stay in use.
	 */
	fetchHetzner: (() => Promise<FetchOutcome<unknown>>) | null;
}

interface EvaluateInput {
	ecb: FetchOutcome<FxRate> | null;
	hetzner: FetchOutcome<unknown> | null;
	/** Set for a fetching run; a re-cost keeps the previous run time. */
	ranAt: Date | null;
	trustFetched?: boolean;
}

/** The stored state of a snapshot (null: none, or it does not parse). */
export function watchStateOf(
	snapshot: SnapshotRecord | null
): WatchState | null {
	const parsed = WatchStateSchema.safeParse(snapshot?.state);
	return parsed.success ? parsed.data : null;
}

function snapshotRecord(input: {
	bookVersion: number;
	evaluation: Evaluation;
	now: Date;
	previous: SnapshotRecord | null;
	publishedVersion: number | null;
	ranAt: Date | null;
}): SnapshotRecord {
	const { evaluation } = input;
	return {
		at: input.now,
		bookVersion: input.bookVersion,
		changes: evaluation.changes,
		fetchError: evaluation.fetchError,
		fetched: evaluation.fetched,
		fx: {
			aboveBuffer: evaluation.fx.aboveBuffer,
			date: evaluation.fx.date,
			error: evaluation.fx.error,
			live: evaluation.fx.live,
			used: evaluation.fx.used,
		},
		items: evaluation.items,
		paused: evaluation.paused,
		problems: evaluation.problems,
		publishedVersion: input.publishedVersion,
		ranAt: input.ranAt ?? input.previous?.ranAt ?? input.now,
		state: evaluation.state,
		status: evaluation.status,
	};
}

const belowFloor = (items: readonly PriceItem[]) =>
	items.some((item) => item.sellable && item.margin < item.floor);

/**
 * The live Hetzner price watch (see `@alchemy/shared/price-watch/evaluate`
 * for the rules). Every API instance checks each minute: it loads the
 * live price book and pause list (so every purchase path reads them),
 * and the instance holding the lease runs the watch at startup and every
 * 6 hours, then the follow-up steps (Polar sync, notices).
 */
export class PriceWatch {
	readonly job: PlatformJob | null;
	private readonly deps: PriceWatchDeps;
	private latest: SnapshotRecord | null = null;
	private live: BookRecord | null = null;
	private pending: BookRecord | null = null;
	private readonly ensure = {
		attemptedAt: null as Date | null,
		attempts: 0,
		done: false,
	};

	constructor(deps: PriceWatchDeps, lease?: PlatformLease) {
		this.deps = deps;
		this.job = deps.fetchHetzner
			? new PlatformJob(
					{
						due: (now) => this.due(now),
						followUp: (now) => this.followUp(now),
						lockName: PRICE_WATCH_LOCK,
						refresh: (now) => this.refresh(now),
						run: (now) => this.run(now),
					},
					PRICE_WATCH_CHECK_MS,
					lease
				)
			: null;
	}

	get applicable(): boolean {
		return this.deps.fetchHetzner !== null;
	}

	/** The Azure check, where it runs. */
	get azure(): AzurePriceWatch | null {
		return this.deps.azure ?? null;
	}

	start(): void {
		this.job?.start();
		this.azure?.start();
	}

	async stop(): Promise<void> {
		await this.job?.stop();
		await this.azure?.stop();
	}

	/** Load the live book, the pause list and Polar ids (every instance, every check). */
	async refresh(_now: Date = new Date()): Promise<void> {
		const { store } = this.deps;
		const [live, pending, latest] = await Promise.all([
			store.liveBook(),
			store.pendingBook(),
			store.latestSnapshot(),
		]);
		this.live = live;
		this.pending = pending;
		this.latest = latest;
		this.install();
		await loadProductIds(this.deps);
	}

	private install(): void {
		const book = this.live?.book ?? SEED_PRICE_BOOK;
		const installed = currentPriceBook();
		if (
			installed.version !== book.version ||
			installed.publishedAt !== book.publishedAt
		) {
			installPriceBook(book);
		}
		installSalePauses(salePausesFromUnits(this.latest?.paused ?? []));
	}

	/** Whether the last fetching run is at least 6 hours old. */
	async due(now: Date): Promise<boolean> {
		const latest = await this.deps.store.latestSnapshot();
		return (
			!latest ||
			now.getTime() - new Date(latest.ranAt).getTime() >= PRICE_WATCH_EVERY_MS
		);
	}

	/**
	 * Fetch Hetzner and the ECB rate, evaluate, publish a reprice, store
	 * the snapshot and alert. `trustFetched`: an operator accepted the
	 * prices Hetzner returns now after checking them by hand.
	 */
	async run(
		now: Date,
		options: { trustFetched?: boolean } = {}
	): Promise<void> {
		const [hetzner, ecb] = await Promise.all([
			this.deps.fetchHetzner?.() ?? Promise.resolve(null),
			this.deps.fetchEcb(),
		]);
		await this.evaluate(now, {
			ecb,
			hetzner,
			ranAt: now,
			trustFetched: options.trustFetched,
		});
	}

	/** Re-cost the last accepted prices at the live book (a version went live). */
	async recost(now: Date): Promise<void> {
		await this.evaluate(now, { ecb: null, hetzner: null, ranAt: null });
	}

	/** An operator run (`trustFetched` to accept a set the guard refused). */
	async runNow(
		options: { trustFetched?: boolean } = {},
		now: Date = new Date()
	): Promise<boolean> {
		if (!this.job) {
			// Without Hetzner billing a run is the Azure check alone.
			return (await this.azure?.runNow(now)) ?? false;
		}
		if (this.azure) {
			await this.azure.runNow(now);
		}
		// The follow-up (Polar sync of a new version, notices) runs under the
		// same lease, right after.
		return await this.job.runNow(async (at) => {
			await this.run(at, options);
			await this.followUp(at);
		}, now);
	}

	private async publish(
		reprice: Reprice,
		now: Date
	): Promise<{
		changes: Reprice["changes"];
		live: boolean;
		version: number;
	} | null> {
		const live = !polarNeeded(this.deps);
		const published = await this.deps.store.publishBook({
			book: reprice.book,
			changes: reprice.changes,
			noticesCreatedAt: null,
			noticesSent: 0,
			polar: {
				attemptedAt: null,
				attempts: 0,
				lastError: null,
				status: live ? "live" : "pending",
				syncedAt: live ? now : null,
			},
		});
		return published
			? { changes: reprice.changes, live, version: reprice.book.version }
			: null;
	}

	private async evaluate(now: Date, input: EvaluateInput): Promise<void> {
		const { store } = this.deps;
		const [previous, live, pending] = await Promise.all([
			store.latestSnapshot(),
			store.liveBook(),
			store.pendingBook(),
		]);
		const book = live?.book ?? SEED_PRICE_BOOK;
		const evaluation = evaluatePriceWatch({
			book,
			ecb: input.ecb,
			hetzner: input.hetzner,
			now,
			pending: pending?.book ?? null,
			previous: watchStateOf(previous),
			trustFetched: input.trustFetched,
		});
		const published = evaluation.reprice
			? await this.publish(evaluation.reprice, now)
			: null;
		const snapshot = snapshotRecord({
			bookVersion: book.version,
			evaluation,
			now,
			previous,
			publishedVersion: published?.version ?? null,
			ranAt: input.ranAt,
		});
		await store.saveSnapshot(snapshot);
		this.latest = snapshot;
		this.live = live;
		this.pending = (await store.pendingBook()) ?? null;
		this.install();
		const refs: SubscriptionRef[] = belowFloor(evaluation.items)
			? await this.deps.subscriptions.all()
			: [];
		for (const event of runAlerts({
			at: now,
			evaluation,
			previousItems: new Map(
				(previous?.items ?? []).map((item) => [item.key, item])
			),
			previousStatus: previous?.status ?? null,
			published,
			refs,
		})) {
			await this.deps.alert(event);
		}
		if (published?.live) {
			await this.wentLive(now, published.version);
		}
	}

	/** A version is live: older pending ones are superseded; re-cost to resume sales. */
	private async wentLive(now: Date, version: number): Promise<void> {
		await this.deps.store.supersedePending(version);
		await this.refresh(now);
		await this.recost(now);
	}

	/** The steps after a run (lease holder, every check). */
	async followUp(now: Date): Promise<void> {
		await this.ensurePolar(now);
		const live = await syncPendingVersion(this.deps, now);
		if (live !== null) {
			await this.wentLive(now, live);
		}
		await createDueNotices(this.deps, now);
		await advanceNotices(this.deps, now);
	}

	/** Create missing Polar products of the live book once per process. */
	private async ensurePolar(now: Date): Promise<void> {
		const { ensure } = this;
		if (ensure.done || !retryDue(ensure.attempts, ensure.attemptedAt, now)) {
			return;
		}
		try {
			await ensurePolarCatalog(this.deps, this.live?.book ?? SEED_PRICE_BOOK);
			ensure.done = true;
		} catch (error) {
			ensure.attempts += 1;
			ensure.attemptedAt = now;
			const message = errorMessage(error);
			log.warn("polar catalog check failed", { error: message });
			if (alertsAtAttempt(ensure.attempts)) {
				await this.deps.alert({
					key: `price_watch:polar_catalog:${ensure.attempts}`,
					message: `Creating the missing Polar products and meters failed (attempt ${ensure.attempts}): ${message}\n\nCheckout of a plan or add-on without a Polar product is refused until this succeeds. It retries by itself.`,
					title: "Polar catalog check is failing",
				});
			}
		}
	}

	/**
	 * The `/health` summary (no token, no raw response). Without Hetzner
	 * billing, the last check and status are the Azure check's.
	 */
	summary(): PriceWatchSummary {
		const bookVersion = currentPriceBook().version;
		const azure = this.azure?.summary();
		if (!this.applicable) {
			return {
				...(azure ? { azure } : {}),
				bookVersion,
				checkedAt: azure?.checkedAt ?? null,
				paused: [],
				pendingVersion: null,
				status: azure?.status ?? "not_applicable",
			};
		}
		return {
			...(azure ? { azure } : {}),
			bookVersion,
			checkedAt: this.latest ? new Date(this.latest.at).toISOString() : null,
			paused: this.latest?.paused ?? [],
			pendingVersion: this.pending?.book.version ?? null,
			status: this.latest?.status ?? "not_run",
		};
	}
}
