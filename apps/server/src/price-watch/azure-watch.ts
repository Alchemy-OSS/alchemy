import { currentPriceBook } from "@alchemy/shared/price-book";
import {
	type AzureCheckAlert,
	type AzureCheckRecord,
	AzureCheckRecordSchema,
	azureCheckSummary,
	evaluateAzureCheck,
} from "@alchemy/shared/price-watch/azure-check";
import {
	AZURE_RETAIL_PRICES_HOST,
	type AzureRetailItem,
	type AzureVmPriceRead,
	azureRetailUrl,
	azureVmPricesFrom,
	azureWatchedRegions,
	azureWatchedSizes,
	parseAzureRetailPage,
} from "@alchemy/shared/price-watch/azure-retail";
import type { AzurePriceWatchSummary } from "@alchemy/shared/price-watch/dto";
import type { FetchOutcome } from "@alchemy/shared/price-watch/evaluate";
import mongoose from "mongoose";

import { createLogger, errorMessage } from "../lib/logger";
import { PlatformJob, type PlatformLease } from "../scheduler/platform-job";
import { PRICE_WATCH_CHECK_MS, PRICE_WATCH_EVERY_MS } from "./job";

const log = createLogger("price-watch.azure");

/**
 * The Azure check of the price watch (issue #57): every 6 hours one
 * instance reads the live Azure VM list prices of the sizes plans run on,
 * in every Azure region of a price zone, from the public Retail Prices API
 * (no credentials), costs every plan at them against the live price book
 * (`@alchemy/shared/price-watch/azure-check`) and alerts the operators
 * when a plan newly falls below its margin floor. Read-only: it never
 * changes a price, in Polar or anywhere, and never pauses a sale.
 */

/** `platform_locks` id of the Azure check's lease. */
export const AZURE_PRICE_WATCH_LOCK = "price-watch-azure";
/** A failed or incomplete read is retried after this long. */
export const AZURE_RETRY_MS = 30 * 60_000;
const PAGE_TIMEOUT_MS = 20_000;
/** One page is at most 1,000 rows (about 600 KB); anything larger is not one. */
const PAGE_MAX_BYTES = 4 * 1024 * 1024;
/** The filtered read is one page today; a runaway `NextPageLink` stops here. */
const MAX_PAGES = 10;

/** What the Azure check reads: sizes and regions. */
export interface AzureWatchScope {
	regions: readonly string[];
	sizes: readonly string[];
}

export const azureWatchScope = (): AzureWatchScope => ({
	regions: azureWatchedRegions(),
	sizes: azureWatchedSizes(),
});

async function readPage(
	url: string,
	fetchImpl: typeof fetch
): Promise<{ items: AzureRetailItem[]; nextPageLink: string | null }> {
	const response = await fetchImpl(url, {
		headers: { Accept: "application/json" },
		redirect: "error",
		signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
	});
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		throw new Error(`The Azure Retail Prices API answered ${response.status}`);
	}
	const text = await response.text();
	if (text.length > PAGE_MAX_BYTES) {
		throw new Error("The Azure Retail Prices answer is too large");
	}
	return parseAzureRetailPage(JSON.parse(text));
}

/** Only `https://prices.azure.com/...` page links are followed. */
function nextPage(link: string | null): string | null {
	if (link === null) {
		return null;
	}
	const url = new URL(link);
	if (url.protocol !== "https:" || url.hostname !== AZURE_RETAIL_PRICES_HOST) {
		throw new Error(`Refusing an Azure price page link to ${url.hostname}`);
	}
	return url.toString();
}

/**
 * The live Linux pay-as-you-go VM prices of `scope` (every page of the
 * filtered read). Returns a failure instead of throwing.
 */
export async function fetchAzureVmPrices(
	scope: AzureWatchScope,
	now: Date,
	fetchImpl: typeof fetch = fetch
): Promise<FetchOutcome<AzureVmPriceRead>> {
	try {
		const items: AzureRetailItem[] = [];
		let url: string | null = azureRetailUrl(scope.sizes, scope.regions);
		for (let page = 0; url !== null; page += 1) {
			if (page >= MAX_PAGES) {
				throw new Error(
					`The Azure Retail Prices answer has more than ${MAX_PAGES} pages`
				);
			}
			const read = await readPage(url, fetchImpl);
			items.push(...read.items);
			url = nextPage(read.nextPageLink);
		}
		return { ok: true, value: azureVmPricesFrom(items, { ...scope, now }) };
	} catch (error) {
		return { error: errorMessage(error), ok: false };
	}
}

/** Where the last check is kept (one document; the job talks to this only). */
export interface AzureCheckStore {
	latest: () => Promise<AzureCheckRecord | null>;
	save: (record: AzureCheckRecord) => Promise<void>;
}

const COLLECTION = "price_watch_azure";
const LATEST_ID = "latest";

/** The MongoDB store: `price_watch_azure`, document `latest`. */
export const mongoAzureCheckStore: AzureCheckStore = {
	async latest() {
		const doc = await mongoose.connection
			.collection<{ _id: string }>(COLLECTION)
			.findOne({ _id: LATEST_ID });
		const parsed = AzureCheckRecordSchema.safeParse(doc);
		return parsed.success ? parsed.data : null;
	},
	async save(record) {
		await mongoose.connection
			.collection<{ _id: string }>(COLLECTION)
			.replaceOne({ _id: LATEST_ID }, record, { upsert: true });
	},
};

export interface AzurePriceWatchDeps {
	alert: (event: AzureCheckAlert) => Promise<void>;
	fetchPrices: (
		scope: AzureWatchScope,
		now: Date
	) => Promise<FetchOutcome<AzureVmPriceRead>>;
	scope?: AzureWatchScope;
	store: AzureCheckStore;
}

/**
 * The scheduled Azure check: every instance reloads the last check each
 * minute (so `/health` is current everywhere); the lease holder reads
 * Azure at startup and every 6 hours (30 minutes after a failed read).
 */
export class AzurePriceWatch {
	readonly job: PlatformJob;
	readonly scope: AzureWatchScope;
	private readonly deps: AzurePriceWatchDeps;
	private latest: AzureCheckRecord | null = null;

	constructor(deps: AzurePriceWatchDeps, lease?: PlatformLease) {
		this.deps = deps;
		this.scope = deps.scope ?? azureWatchScope();
		this.job = new PlatformJob(
			{
				due: (now) => this.due(now),
				lockName: AZURE_PRICE_WATCH_LOCK,
				refresh: () => this.refresh(),
				run: async (now) => {
					await this.run(now);
				},
			},
			PRICE_WATCH_CHECK_MS,
			lease
		);
	}

	start(): void {
		this.job.start();
	}

	async stop(): Promise<void> {
		await this.job.stop();
	}

	async refresh(): Promise<void> {
		this.latest = await this.deps.store.latest();
	}

	async due(now: Date): Promise<boolean> {
		const latest = await this.deps.store.latest();
		if (!latest) {
			return true;
		}
		const wait = latest.error === null ? PRICE_WATCH_EVERY_MS : AZURE_RETRY_MS;
		return now.getTime() - latest.checkedAt.getTime() >= wait;
	}

	/** Read Azure, cost every plan, store the check and alert. */
	async run(now: Date): Promise<AzureCheckRecord> {
		const [read, previous] = await Promise.all([
			this.deps.fetchPrices(this.scope, now),
			this.deps.store.latest(),
		]);
		const { alerts, record } = evaluateAzureCheck({
			book: currentPriceBook(),
			now,
			previous,
			read,
			...this.scope,
		});
		await this.deps.store.save(record);
		this.latest = record;
		log.info("azure price check", {
			belowFloor: record.violations.length,
			changed: record.changes.length,
			error: record.error,
			status: record.status,
		});
		for (const alert of alerts) {
			await this.deps
				.alert(alert)
				.catch((error) =>
					log.warn("azure price alert failed", { error: errorMessage(error) })
				);
		}
		return record;
	}

	/** An operator run under the lease; false while another one holds it. */
	async runNow(now: Date = new Date()): Promise<boolean> {
		return await this.job.runNow(async (at) => {
			await this.run(at);
		}, now);
	}

	summary(): AzurePriceWatchSummary {
		return azureCheckSummary(this.latest, this.scope);
	}
}
