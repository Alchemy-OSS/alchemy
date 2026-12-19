import {
	ValueCapacityEvent,
	type ValueCapacityEventFields,
} from "@alchemy/db/models/value-capacity-event.model";
import { isAzureLocation, type LocationId } from "@alchemy/shared/locations";
import { currentOpenLocations } from "@alchemy/shared/open-locations";
import {
	AZURE_RETAIL_PRICES_HOST,
	type AzureRetailItem,
	azureRetailUrl,
	parseAzureRetailPage,
} from "@alchemy/shared/price-watch/azure-retail";
import { chooseValueSource } from "@alchemy/shared/value-sources";
import {
	AZURE_SPOT_HOURLY_USD,
	VALUE_OFFER_LIST,
	type ValueOffer,
	type ValueStockEntry,
	type ValueStockResponse,
	valueOfferDto,
	valueOfferIn,
	valueSoldWith,
} from "@alchemy/shared/value-tier";

import { valueProductId } from "../billing/value-products";
import type { AppConfig } from "../config";
import { createLogger, errorMessage } from "../lib/logger";
import type { SpotFailureKind } from "../nodes/azure-spot";
import { OvhVpsStock } from "./value-ovh";

/**
 * Issue #99: whether Value capacity is in stock, per plan and region,
 * checked live. Azure gives a resource-group-scoped service principal no
 * stock read of its own (the Spot placement score, the quota usage and
 * the eviction rates of Resource Graph are subscription-wide reads), so
 * the check combines what can be read with what Azure told us:
 *
 * 1. Azure's public Retail Prices API still sells Spot of the size in the
 *    region (a live Spot price row), and that price is at most twice the
 *    price the offer was costed on (`AZURE_SPOT_HOURLY_USD`): a Spot price
 *    climbs towards pay-as-you-go when spare capacity runs short.
 * 2. No pause of the size in the region: every Spot create or start that
 *    Azure refuses (no capacity, no quota, a policy) and every eviction is
 *    recorded and pauses Value there for a while
 *    ({@link VALUE_PAUSE_MS}).
 *
 * The Spot price is read at most every {@link SPOT_PRICE_TTL_MS}; a failed
 * read keeps the last answer for a day, then counts as out of stock.
 */

const log = createLogger("value-capacity");

export type ValueEventKind = SpotFailureKind | "eviction";

const HOUR_MS = 3_600_000;

/** How long Value of a size pauses in a region after each kind of event. */
export const VALUE_PAUSE_MS: Readonly<Record<ValueEventKind, number>> = {
	capacity: HOUR_MS,
	eviction: 6 * HOUR_MS,
	policy: 24 * HOUR_MS,
	quota: 6 * HOUR_MS,
};

/** A live Spot price above this many times the costed one reads as out of stock. */
export const SPOT_PRICE_CEILING = 2;
export const SPOT_PRICE_TTL_MS = 6 * HOUR_MS;
const SPOT_PRICE_STALE_MS = 24 * HOUR_MS;
const MAX_PAGES = 20;
/** Regions per Retail Prices request (long OR filters answer 400). */
const REGIONS_PER_READ = 4;

export interface ValuePause {
	kind: ValueEventKind;
	region: string;
	size: string;
	until: Date;
}

/** Where the pauses are kept. */
export interface ValueCapacityStore {
	/** The pauses still running at `now`. */
	active: (now: Date) => Promise<ValuePause[]>;
	/** Start (or replace) the pause of a size in a region. */
	pause: (pause: ValuePause, at: Date) => Promise<void>;
}

const pauseKey = (region: string, size: string) => `${region}:${size}`;

export class MemoryValueCapacityStore implements ValueCapacityStore {
	readonly pauses = new Map<string, ValuePause>();

	active(now: Date): Promise<ValuePause[]> {
		return Promise.resolve(
			[...this.pauses.values()].filter((pause) => pause.until > now)
		);
	}

	pause(pause: ValuePause): Promise<void> {
		this.pauses.set(pauseKey(pause.region, pause.size), pause);
		return Promise.resolve();
	}
}

/** The pauses in Mongo (`value_capacity_events`, removed by a TTL index). */
export class MongoValueCapacityStore implements ValueCapacityStore {
	async active(now: Date): Promise<ValuePause[]> {
		const docs = await ValueCapacityEvent.find({ until: { $gt: now } })
			.lean<ValueCapacityEventFields[]>()
			.exec();
		return docs.map(({ kind, region, size, until }) => ({
			kind,
			region,
			size,
			until,
		}));
	}

	async pause(pause: ValuePause, at: Date): Promise<void> {
		await ValueCapacityEvent.updateOne(
			{ _id: pauseKey(pause.region, pause.size) },
			{ $set: { ...pause, at } },
			{ upsert: true }
		).exec();
	}
}

// ---------------------------------------------------------------------------
// Live Spot prices (Azure Retail Prices API, public, no key)
// ---------------------------------------------------------------------------

/** Spot price per hour, USD, by `size:region`. */
export type SpotPrices = ReadonlyMap<string, number>;

const SPOT = /\bSpot\b/i;
const NOT_SPOT = /\b(low priority|windows)\b/i;

/** Whether a row is a Linux Spot VM price per hour in USD. */
export function isLinuxSpot(item: AzureRetailItem): boolean {
	return (
		item.type === "Consumption" &&
		item.currencyCode === "USD" &&
		item.serviceName === "Virtual Machines" &&
		(SPOT.test(item.skuName) || SPOT.test(item.meterName)) &&
		!NOT_SPOT.test(item.productName) &&
		!NOT_SPOT.test(item.skuName) &&
		item.unitOfMeasure === "1 Hour" &&
		Number.isFinite(item.retailPrice) &&
		item.retailPrice > 0
	);
}

/**
 * The Linux Spot price of each size in each region, from the rows of a
 * Retail Prices answer: where several match, the one in effect at `now`
 * that started last.
 */
export function spotPricesFrom(
	items: readonly AzureRetailItem[],
	now: Date
): Map<string, number> {
	const best = new Map<string, { price: number; start: number }>();
	for (const item of items) {
		const start = Date.parse(item.effectiveStartDate);
		if (!isLinuxSpot(item) || start > now.getTime()) {
			continue;
		}
		const key = pauseKey(item.armRegionName, item.armSkuName);
		const seen = best.get(key);
		if (!seen || start > seen.start) {
			best.set(key, { price: item.retailPrice, start });
		}
	}
	return new Map([...best].map(([key, { price }]) => [key, price]));
}

/** Read the Spot prices of `sizes` in `regions`, following the answer's pages. */
export async function readAzureSpotPrices(
	fetchFn: typeof fetch,
	sizes: readonly string[],
	regions: readonly string[],
	now: Date = new Date()
): Promise<Map<string, number>> {
	const items: AzureRetailItem[] = [];
	for (let i = 0; i < regions.length; i += REGIONS_PER_READ) {
		let url: string | null = azureRetailUrl(
			sizes,
			regions.slice(i, i + REGIONS_PER_READ)
		);
		for (let page = 0; url && page < MAX_PAGES; page += 1) {
			// Each page names the next, so they are read one after another.
			const response = await fetchFn(url, {
				headers: { accept: "application/json" },
			});
			if (!response.ok) {
				throw new Error(`Azure Retail Prices answered ${response.status}`);
			}
			const read = parseAzureRetailPage(await response.json());
			items.push(...read.items);
			url =
				read.nextPageLink &&
				new URL(read.nextPageLink).hostname === AZURE_RETAIL_PRICES_HOST
					? read.nextPageLink
					: null;
		}
	}
	return spotPricesFrom(items, now);
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

export interface ValueCapacityOptions {
	now?: () => Date;
	/**
	 * Whether a plan's Value offer is on sale here (its Polar product is
	 * configured); default: every offer. Offers not on sale are not listed.
	 */
	onSale?: (planId: string) => boolean;
	/** Open locations (default: the installed ones). */
	openLocations?: () => readonly LocationId[];
	/** OVH VPS stock (`VALUE_OVH_ENABLED`); absent: OVH is off. */
	ovh?: Pick<OvhVpsStock, "inStockFor"> | null;
	/** The live Spot prices of sizes in regions. */
	readSpotPrices: (
		sizes: readonly string[],
		regions: readonly string[]
	) => Promise<SpotPrices>;
	store: ValueCapacityStore;
}

const VALUE_SPOT_SIZES = [
	...new Set(VALUE_OFFER_LIST.flatMap((offer) => offer.spotSizes)),
].sort();

export class ValueCapacity {
	private readonly options: ValueCapacityOptions;
	private prices: { at: number; prices: SpotPrices } | null = null;
	private reading: Promise<SpotPrices> | null = null;

	constructor(options: ValueCapacityOptions) {
		this.options = options;
	}

	private now(): Date {
		return this.options.now?.() ?? new Date();
	}

	private openAzureRegions(): LocationId[] {
		const open = this.options.openLocations?.() ?? currentOpenLocations();
		return open.filter(isAzureLocation);
	}

	/** The live Spot prices, read again once they are {@link SPOT_PRICE_TTL_MS} old. */
	private spotPrices(): Promise<SpotPrices> {
		const now = this.now().getTime();
		if (this.prices && now - this.prices.at < SPOT_PRICE_TTL_MS) {
			return Promise.resolve(this.prices.prices);
		}
		this.reading ??= this.readPrices(now).finally(() => {
			this.reading = null;
		});
		return this.reading;
	}

	private async readPrices(now: number): Promise<SpotPrices> {
		const regions = this.openAzureRegions();
		if (regions.length === 0) {
			return new Map();
		}
		try {
			const prices = await this.options.readSpotPrices(
				VALUE_SPOT_SIZES,
				regions
			);
			this.prices = { at: now, prices };
			return prices;
		} catch (error) {
			log.warn("Spot price read failed", { error: errorMessage(error) });
			if (this.prices && now - this.prices.at < SPOT_PRICE_STALE_MS) {
				return this.prices.prices;
			}
			return new Map();
		}
	}

	/**
	 * The Spot size a new Value server of `offer` gets in `region`: the
	 * first of the offer's sizes Azure sells Spot of there at a price within
	 * {@link SPOT_PRICE_CEILING}, with no pause; null when none is in stock.
	 */
	async spotSizeFor(
		offer: ValueOffer,
		region: LocationId
	): Promise<string | null> {
		if (!isAzureLocation(region)) {
			return null;
		}
		const [prices, pauses] = await Promise.all([
			this.spotPrices(),
			this.options.store.active(this.now()),
		]);
		const paused = new Set(
			pauses.map((pause) => pauseKey(pause.region, pause.size))
		);
		for (const size of offer.spotSizes) {
			const live = prices.get(pauseKey(region, size));
			const costed = AZURE_SPOT_HOURLY_USD[size]?.[region];
			if (
				live !== undefined &&
				costed !== undefined &&
				live <= costed * SPOT_PRICE_CEILING &&
				!paused.has(pauseKey(region, size))
			) {
				return size;
			}
		}
		return null;
	}

	/** Whether Value of a plan is on sale and in stock in a location. */
	async inStock(planId: string, location: LocationId): Promise<boolean> {
		const offer = valueOfferIn(planId, location);
		return offer ? (await this.spotSizeFor(offer, location)) !== null : false;
	}

	/** Azure refused Spot of a size in a region, or took a VM of it back. */
	async record(
		region: string,
		size: string,
		kind: ValueEventKind
	): Promise<void> {
		const at = this.now();
		const until = new Date(at.getTime() + VALUE_PAUSE_MS[kind]);
		log.info("Value capacity paused", { kind, region, size, until });
		await this.options.store.pause({ kind, region, size, until }, at);
	}

	/**
	 * OVH VPS of a plan in a location (read-only, only while OVH is on): the
	 * datacenter {@link chooseValueSource} picks there, or why none.
	 */
	private async ovhStock(
		planId: string,
		location: LocationId
	): Promise<Pick<ValueStockEntry, "ovhVps">> {
		const { ovh } = this.options;
		if (!(ovh && isAzureLocation(location))) {
			return {};
		}
		const decision = chooseValueSource(location, planId, {
			azureSpotInStock: false,
			estimatedMonthlyGb: null,
			ovhEnabled: true,
			ovhInStock: await ovh.inStockFor(planId),
		});
		const choice =
			decision.choice?.source === "ovh-vps" ? decision.choice : null;
		const skip = decision.skipped.find((step) => step.source === "ovh-vps");
		if (!(choice || skip)) {
			// No OVH in this location's order (Japan).
			return {};
		}
		return {
			ovhVps: {
				datacenter: choice?.datacenter ?? null,
				reason: skip?.reason ?? null,
			},
		};
	}

	/** `GET /api/catalog/value`: the offers and their stock in every open Azure region. */
	async stock(): Promise<ValueStockResponse> {
		const regions = this.openAzureRegions();
		const onSale = this.options.onSale ?? (() => true);
		const offers = VALUE_OFFER_LIST.filter(
			(offer) =>
				onSale(offer.planId) &&
				regions.some((region) => valueOfferIn(offer.planId, region))
		);
		const stock = await Promise.all(
			offers.flatMap((offer) =>
				regions.map(async (location) => ({
					inStock: await this.inStock(offer.planId, location),
					location,
					...(await this.ovhStock(offer.planId, location)),
					planId: offer.planId,
				}))
			)
		);
		return {
			checkedAt: this.now().toISOString(),
			offers: offers.map(valueOfferDto),
			stock,
		};
	}
}

/** The answer of an API that does not sell Value. */
export const noValueStock = (): ValueStockResponse => ({
	checkedAt: new Date().toISOString(),
	offers: [],
	stock: [],
});

/**
 * The Value check of the API's config: only where servers run on Azure
 * (`PROVISIONER_DRIVER=azure`) and are billed by subscription; null
 * otherwise (no Value is sold).
 */
export function valueCapacityFor(
	config: Pick<
		AppConfig,
		"azure" | "billingMode" | "polarProducts" | "provisionerDriver" | "valueOvh"
	>
): ValueCapacity | null {
	if (
		config.provisionerDriver !== "azure" ||
		!config.azure ||
		!valueSoldWith(config.billingMode)
	) {
		return null;
	}
	return new ValueCapacity({
		onSale: (planId) =>
			valueProductId(config.polarProducts, config.billingMode, planId) !== null,
		ovh: config.valueOvh ? new OvhVpsStock({ fetchFn: fetch }) : null,
		readSpotPrices: (sizes, regions) =>
			readAzureSpotPrices(fetch, sizes, regions),
		store: new MongoValueCapacityStore(),
	});
}
