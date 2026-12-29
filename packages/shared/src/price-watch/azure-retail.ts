import { z } from "zod";

import type { AzureVmHourlyPrices } from "../azure-costs";
import { zoneAzureRegions } from "../azure-costs";
import { azurePlanSize } from "../azure-sizes";
import type { AzureLocationId } from "../locations";
import { isRetiredPlan, PLAN_LIST, PRICE_ZONE_LIST } from "../plans";

/**
 * The Azure VM prices the price watch reads: the public Azure Retail
 * Prices API (no credentials,
 * https://learn.microsoft.com/rest/api/cost-management/retail-prices/azure-retail-prices).
 * One request asks for every size a plan that is not retired runs on
 * (`AZURE_PLAN_SIZES`) in every Azure region of a price zone; the answer
 * holds Linux, Windows, Spot, Low Priority and Cloud Services meters, of
 * which only the Linux pay-as-you-go (`Consumption`) hourly price is kept.
 */

export const AZURE_RETAIL_PRICES_URL =
	"https://prices.azure.com/api/retail/prices";
/** The only host a `NextPageLink` is followed to. */
export const AZURE_RETAIL_PRICES_HOST = "prices.azure.com";

/** The Azure sizes the plans run on (retired plans left out), sorted. */
export function azureWatchedSizes(): string[] {
	const sizes = PLAN_LIST.filter((plan) => !isRetiredPlan(plan))
		.map(azurePlanSize)
		.filter((size): size is string => size !== null);
	return [...new Set(sizes)].sort();
}

/** Every Azure region of a price zone (where plans are priced), sorted. */
export function azureWatchedRegions(): AzureLocationId[] {
	return [...new Set(PRICE_ZONE_LIST.flatMap(zoneAzureRegions))].sort();
}

const NAME = /^[A-Za-z0-9_]+$/;

const anyOf = (field: string, values: readonly string[]): string =>
	`(${values.map((value) => `${field} eq '${value}'`).join(" or ")})`;

/** The OData `$filter` of one read: the sizes in the regions, pay-as-you-go. */
export function azureRetailFilter(
	sizes: readonly string[],
	regions: readonly string[]
): string {
	if (sizes.length === 0 || regions.length === 0) {
		throw new Error("No Azure size or region to read prices for");
	}
	for (const value of [...sizes, ...regions]) {
		if (!NAME.test(value)) {
			throw new Error(`Not an Azure size or region name: "${value}"`);
		}
	}
	return [
		"serviceName eq 'Virtual Machines'",
		"priceType eq 'Consumption'",
		anyOf("armSkuName", sizes),
		anyOf("armRegionName", regions),
	].join(" and ");
}

/** The first page's URL of one read. */
export function azureRetailUrl(
	sizes: readonly string[],
	regions: readonly string[]
): string {
	const url = new URL(AZURE_RETAIL_PRICES_URL);
	url.searchParams.set("$filter", azureRetailFilter(sizes, regions));
	return url.toString();
}

/** One price row (only the fields the watch reads; Azure sends more). */
export const AzureRetailItemSchema = z.object({
	armRegionName: z.string(),
	armSkuName: z.string(),
	currencyCode: z.string(),
	effectiveStartDate: z.string(),
	meterName: z.string(),
	productName: z.string(),
	retailPrice: z.number(),
	serviceName: z.string(),
	skuName: z.string(),
	tierMinimumUnits: z.number().optional(),
	type: z.string(),
	unitOfMeasure: z.string(),
});
export type AzureRetailItem = z.infer<typeof AzureRetailItemSchema>;

const AzureRetailPageSchema = z.object({
	BillingCurrency: z.string().optional(),
	Items: z.array(z.unknown()),
	NextPageLink: z.string().nullable().optional(),
});

/**
 * One page of the API's answer: its price rows (a row missing a field
 * the watch reads is skipped) and the next page's link. Throws when the
 * body is not a price list.
 */
export function parseAzureRetailPage(body: unknown): {
	items: AzureRetailItem[];
	nextPageLink: string | null;
} {
	const page = AzureRetailPageSchema.safeParse(body);
	if (!page.success) {
		throw new Error("The Azure Retail Prices answer is not a price list");
	}
	const items = page.data.Items.flatMap((raw) => {
		const item = AzureRetailItemSchema.safeParse(raw);
		return item.success ? [item.data] : [];
	});
	return { items, nextPageLink: page.data.NextPageLink ?? null };
}

const NOT_PAY_AS_YOU_GO = /\b(spot|low priority)\b/i;
const WINDOWS = /\bWindows\b/i;

/**
 * Whether a row is a Linux pay-as-you-go VM price per hour in USD: not
 * Windows (product "... Windows"), not Cloud Services, not Spot or Low
 * Priority, not a reservation or Dev/Test price, the first price tier.
 */
export function isLinuxPayAsYouGo(item: AzureRetailItem): boolean {
	return (
		item.type === "Consumption" &&
		item.currencyCode === "USD" &&
		item.serviceName === "Virtual Machines" &&
		item.productName.startsWith("Virtual Machines ") &&
		!WINDOWS.test(item.productName) &&
		!NOT_PAY_AS_YOU_GO.test(item.skuName) &&
		!NOT_PAY_AS_YOU_GO.test(item.meterName) &&
		item.unitOfMeasure === "1 Hour" &&
		(item.tierMinimumUnits ?? 0) === 0 &&
		Number.isFinite(item.retailPrice) &&
		item.retailPrice > 0
	);
}

export interface AzureVmPriceRead {
	/** `size:region` pairs the answer had no Linux pay-as-you-go price for. */
	missing: string[];
	prices: AzureVmHourlyPrices;
}

/**
 * The Linux pay-as-you-go hourly price of each watched size in each
 * watched region. Where several rows match, the one in effect at `now`
 * with the latest start date wins; a row that starts after `now` is not
 * in effect yet.
 */
export function azureVmPricesFrom(
	items: readonly AzureRetailItem[],
	watch: {
		now: Date;
		regions: readonly string[];
		sizes: readonly string[];
	}
): AzureVmPriceRead {
	const best = new Map<string, { price: number; start: number }>();
	for (const item of items) {
		const start = Date.parse(item.effectiveStartDate);
		if (
			!(
				isLinuxPayAsYouGo(item) &&
				watch.sizes.includes(item.armSkuName) &&
				watch.regions.includes(item.armRegionName) &&
				Number.isFinite(start) &&
				start <= watch.now.getTime()
			)
		) {
			continue;
		}
		const key = `${item.armSkuName}:${item.armRegionName}`;
		const known = best.get(key);
		if (!known || start > known.start) {
			best.set(key, { price: item.retailPrice, start });
		}
	}
	const prices: Record<string, Partial<Record<AzureLocationId, number>>> = {};
	const missing: string[] = [];
	for (const size of watch.sizes) {
		for (const region of watch.regions) {
			const found = best.get(`${size}:${region}`);
			if (found) {
				prices[size] = {
					...prices[size],
					[region as AzureLocationId]: found.price,
				};
			} else {
				missing.push(`${size}:${region}`);
			}
		}
	}
	return { missing, prices };
}
