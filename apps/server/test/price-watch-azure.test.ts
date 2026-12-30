import { afterEach, describe, expect, it } from "bun:test";
import { AZURE_VM_HOURLY_USD } from "@alchemy/shared/azure-costs";
import {
	installPriceBook,
	type PriceBook,
	SEED_PRICE_BOOK,
} from "@alchemy/shared/price-book";
import type { AzureCheckRecord } from "@alchemy/shared/price-watch/azure-check";
import {
	type AzureVmPriceRead,
	azureVmPricesFrom,
	azureWatchedRegions,
	azureWatchedSizes,
	parseAzureRetailPage,
} from "@alchemy/shared/price-watch/azure-retail";
import type { FetchOutcome } from "@alchemy/shared/price-watch/evaluate";
import {
	type AzureCheckStore,
	AzurePriceWatch,
	fetchAzureVmPrices,
} from "../src/price-watch/azure-watch";
import { PriceWatch } from "../src/price-watch/job";
import { azureCheckApplies } from "../src/price-watch/wiring";
import type { OpsEvent } from "../src/services/platform-watchdog";
import recorded from "./fixtures/azure-retail-prices.json";
import {
	memoryLease,
	memoryNotices,
	memoryStore,
	memorySubscriptions,
} from "./helpers/price-watch-fakes";

/**
 * Issue #57: the price watch reads live Azure VM prices (Retail Prices
 * API) for the sizes and regions plans are sold in, and flags a plan
 * below its margin floor. `fixtures/azure-retail-prices.json` is a real
 * answer of the API (read 2026-12-19), cut to three size and region pairs.
 */

const T0 = new Date("2026-12-19T00:00:00.000Z");
const HOUR = 60 * 60_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

// The fixture's sizes: the plan sizes when it was recorded (B v2).
const SPARK = "Standard_B2als_v2";
const EMBER = "Standard_B4als_v2";
const BLAZE = "Standard_B4as_v2";
// The plan sizes since issue #101 (AMD D v6).
const PLAN_SPARK = "Standard_D2als_v6";
const PLAN_EMBER = "Standard_D4als_v6";
const PLAN_BLAZE = "Standard_D4as_v6";
const FIXTURE_SCOPE = {
	regions: ["eastus", "swedencentral", "westeurope"],
	sizes: [SPARK, EMBER, BLAZE],
};

afterEach(() => {
	installPriceBook(SEED_PRICE_BOOK);
});

const answer = (body: unknown, status = 200) =>
	((_url: string) =>
		Promise.resolve(
			Response.json(body, { status })
		)) as unknown as typeof fetch;

/**
 * A price book where every Azure plan clears its floors at the committed
 * list prices; Spark only just (20 cents an hour against a West Europe
 * cost of about 11.5), so a VM price rise there breaks it.
 */
const TIGHT_BOOK: PriceBook = {
	...SEED_PRICE_BOOK,
	plans: {
		...SEED_PRICE_BOOK.plans,
		blaze: {
			priceHibernatedHourlyCents: 100,
			priceHourlyCents: 1000,
			priceMonthlyCents: 100_000,
		},
		ember: {
			priceHibernatedHourlyCents: 100,
			priceHourlyCents: 1000,
			priceMonthlyCents: 100_000,
		},
		spark: {
			priceHibernatedHourlyCents: 100,
			priceHourlyCents: 20,
			priceMonthlyCents: 20_000,
		},
	},
	version: 3,
};

/** Live prices equal to the committed list prices, with one change. */
function listPrices(
	change?: (prices: Record<string, Record<string, number>>) => void
): FetchOutcome<AzureVmPriceRead> {
	const prices = structuredClone(AZURE_VM_HOURLY_USD) as Record<
		string,
		Record<string, number>
	>;
	change?.(prices);
	return { ok: true, value: { missing: [], prices } };
}

function memoryAzureStore(): AzureCheckStore & { saved: AzureCheckRecord[] } {
	const saved: AzureCheckRecord[] = [];
	return {
		latest: () => Promise.resolve(saved.at(-1) ?? null),
		save: (record) => {
			saved.push(record);
			return Promise.resolve();
		},
		saved,
	};
}

function azureSetup() {
	const alerts: OpsEvent[] = [];
	const store = memoryAzureStore();
	const reads = { next: listPrices() };
	const azure = new AzurePriceWatch(
		{
			alert: (event) => {
				alerts.push(event);
				return Promise.resolve();
			},
			fetchPrices: () => Promise.resolve(reads.next),
			store,
		},
		memoryLease()
	);
	return { alerts, azure, reads, store };
}

describe("Azure Retail Prices answer", () => {
	it("keeps only the Linux pay-as-you-go price of each size and region", () => {
		const page = parseAzureRetailPage(recorded);
		expect(page.items).toHaveLength(19);
		expect(page.nextPageLink).toBeNull();
		const read = azureVmPricesFrom(page.items, { ...FIXTURE_SCOPE, now: T0 });
		// Not Windows (0.0524), Spot (0.03888), Low Priority (0.00864) or
		// Cloud Services (0.0524).
		expect(read.prices).toEqual({
			[BLAZE]: { eastus: 0.15 },
			[EMBER]: { swedencentral: 0.138 },
			[SPARK]: { westeurope: 0.0432 },
		});
		expect(read.missing).toEqual([
			`${SPARK}:eastus`,
			`${SPARK}:swedencentral`,
			`${EMBER}:eastus`,
			`${EMBER}:westeurope`,
			`${BLAZE}:swedencentral`,
			`${BLAZE}:westeurope`,
		]);
	});

	it("takes the price in effect now, skips malformed rows and refuses a body that is not a price list", () => {
		const linux = recorded.Items.find(
			(item) =>
				item.armSkuName === SPARK &&
				item.productName === "Virtual Machines Basv2 Series" &&
				item.skuName === "B2als v2"
		);
		const page = parseAzureRetailPage({
			Items: [
				linux,
				{
					...linux,
					effectiveStartDate: "2026-12-01T00:00:00Z",
					retailPrice: 0.05,
				},
				{
					...linux,
					effectiveStartDate: "2027-01-01T00:00:00Z",
					retailPrice: 0.9,
				},
				{ ...linux, retailPrice: "free" },
			],
			NextPageLink: null,
		});
		expect(page.items).toHaveLength(3);
		const read = azureVmPricesFrom(page.items, {
			now: T0,
			regions: ["westeurope"],
			sizes: [SPARK],
		});
		expect(read.prices).toEqual({ [SPARK]: { westeurope: 0.05 } });
		expect(() => parseAzureRetailPage({ error: "throttled" })).toThrow();
		expect(() => parseAzureRetailPage("<html>")).toThrow();
	});

	it("reads every page through prices.azure.com and fails without throwing", async () => {
		const urls: string[] = [];
		const paged = ((url: string) => {
			urls.push(url);
			const first = urls.length === 1;
			return Promise.resolve(
				Response.json({
					Items: first ? recorded.Items.slice(0, 10) : recorded.Items.slice(10),
					NextPageLink: first
						? "https://prices.azure.com:443/api/retail/prices?$skip=10"
						: null,
				})
			);
		}) as unknown as typeof fetch;
		const read = await fetchAzureVmPrices(FIXTURE_SCOPE, T0, paged);
		expect(read.ok && read.value.prices[SPARK]).toEqual({ westeurope: 0.0432 });
		expect(urls).toHaveLength(2);
		const filter = new URL(urls[0] ?? "").searchParams.get("$filter");
		expect(filter).toContain("priceType eq 'Consumption'");
		expect(filter).toContain(`armSkuName eq '${SPARK}'`);
		expect(filter).toContain("armRegionName eq 'westeurope'");

		expect(
			await fetchAzureVmPrices(FIXTURE_SCOPE, T0, answer({}, 503))
		).toEqual({
			error: "The Azure Retail Prices API answered 503",
			ok: false,
		});
		const elsewhere = answer({
			Items: [],
			NextPageLink: "https://example.com/api/retail/prices?$skip=100",
		});
		expect((await fetchAzureVmPrices(FIXTURE_SCOPE, T0, elsewhere)).ok).toBe(
			false
		);
	});

	it("tries again on a new connection when one hangs, and gives up after the last try", async () => {
		const reuse: unknown[] = [];
		const hangs = (times: number) =>
			((_url: string, init: RequestInit) => {
				reuse.push(init.keepalive);
				return reuse.length > times
					? Promise.resolve(Response.json(recorded))
					: new Promise((_resolve, reject) => {
							init.signal?.addEventListener("abort", () =>
								reject(init.signal?.reason)
							);
						});
			}) as unknown as typeof fetch;
		const tries = [5, 5, 5];

		const read = await fetchAzureVmPrices(FIXTURE_SCOPE, T0, hangs(2), tries);
		expect(read.ok && read.value.prices[SPARK]).toEqual({ westeurope: 0.0432 });
		expect(reuse).toEqual([false, false, false]);

		reuse.length = 0;
		const failed = await fetchAzureVmPrices(FIXTURE_SCOPE, T0, hangs(9), tries);
		expect(failed.ok).toBe(false);
		expect(reuse).toHaveLength(3);
	});

	it("does not repeat a read that Azure refused", async () => {
		let reads = 0;
		const refused = (() => {
			reads += 1;
			return Promise.resolve(new Response("{}", { status: 503 }));
		}) as unknown as typeof fetch;
		expect((await fetchAzureVmPrices(FIXTURE_SCOPE, T0, refused)).ok).toBe(
			false
		);
		expect(reads).toBe(1);
	});

	it("watches the size of every sellable Azure plan in every Azure region of a price zone", () => {
		expect(azureWatchedSizes()).toEqual(
			[PLAN_SPARK, PLAN_BLAZE, PLAN_EMBER].sort()
		);
		expect(azureWatchedRegions()).toHaveLength(12);
		expect(azureWatchedRegions()).toContain("southeastasia");
	});
});

describe("Azure price check", () => {
	it("flags a plan whose margin falls below the floor after an Azure price rise, and changes no price", async () => {
		installPriceBook(TIGHT_BOOK);
		const { alerts, azure, reads, store } = azureSetup();

		await azure.job.tick(T0);
		expect(azure.summary()).toMatchObject({
			belowFloor: 0,
			changed: 0,
			checkedAt: T0.toISOString(),
			flagged: [],
			status: "ok",
		});
		expect(alerts).toEqual([]);

		// West Europe D2als v6 goes from $0.0972 to $0.25 an hour.
		reads.next = listPrices((prices) => {
			(prices[PLAN_SPARK] as Record<string, number>).westeurope = 0.25;
		});
		await azure.job.tick(at(6 * HOUR));
		const summary = azure.summary();
		expect(summary.status).toBe("below_floor");
		expect(summary.flagged).toEqual(["plan:spark:eu"]);
		expect(summary.changed).toBe(1);
		expect(summary.checkedAt).toBe(at(6 * HOUR).toISOString());
		const latest = store.saved.at(-1);
		expect(latest?.changes).toEqual([
			{
				listUsd: 0.0972,
				liveUsd: 0.25,
				region: "westeurope",
				size: PLAN_SPARK,
			},
		]);
		expect(
			new Set(latest?.violations.map((v) => `${v.planId}:${v.region}`))
		).toEqual(new Set(["spark:westeurope"]));
		expect(alerts.map((alert) => alert.title)).toEqual([
			"Azure prices: plans below the margin floor",
		]);
		expect(alerts[0]?.message).toContain(
			"spark running_hourly_gross in westeurope"
		);

		// Read-only: the price book is untouched; the same prices alert once.
		expect(TIGHT_BOOK.plans.spark?.priceHourlyCents).toBe(20);
		await azure.job.tick(at(12 * HOUR));
		expect(alerts).toHaveLength(1);
	});

	it("keeps the last good prices when a read fails and retries in 30 minutes", async () => {
		installPriceBook(TIGHT_BOOK);
		const { azure, reads } = azureSetup();
		await azure.job.tick(T0);
		reads.next = { error: "getaddrinfo ENOTFOUND", ok: false };
		await azure.runNow(at(6 * HOUR));
		expect(azure.summary()).toMatchObject({
			error: "getaddrinfo ENOTFOUND",
			pricedAt: T0.toISOString(),
			status: "fetch_failed",
		});
		expect(await azure.due(at(6 * HOUR + 29 * 60_000))).toBe(false);
		expect(await azure.due(at(6 * HOUR + 30 * 60_000))).toBe(true);
	});

	it("gives /health a check time and status where Hetzner billing does not apply", async () => {
		const { azure } = azureSetup();
		const watch = new PriceWatch(
			{
				alert: () => Promise.resolve(),
				azure,
				billingMode: "subscription",
				fetchEcb: () => Promise.resolve({ error: "unused", ok: false }),
				fetchHetzner: null,
				noticeSender: {
					activity: () => Promise.resolve(),
					brand: "Alchemy",
					email: null,
					webUrl: "https://app.test",
				},
				notices: memoryNotices(),
				polar: null,
				products: {},
				store: memoryStore(),
				subscriptions: memorySubscriptions([]),
			},
			memoryLease()
		);
		expect(watch.summary()).toMatchObject({
			checkedAt: null,
			status: "not_run",
		});
		expect(await watch.runNow({}, T0)).toBe(true);
		const summary = watch.summary();
		expect(summary.checkedAt).toBe(T0.toISOString());
		// The seed prices are below the floor at Azure list prices (issue #4).
		expect(summary.status).toBe("below_floor");
		expect(summary.azure?.sizes).toEqual(azureWatchedSizes());
		expect(summary.azure?.startupCredit).toBe(true);
		expect(summary.paused).toEqual([]);
	});

	it("runs where customers buy on Azure or Hetzner billing does not apply", () => {
		// The live site: PROVISIONER_DRIVER=local, so no Hetzner watch.
		expect(azureCheckApplies({ serverCloud: "hetzner" }, false)).toBe(true);
		expect(azureCheckApplies({ serverCloud: "azure" }, true)).toBe(true);
		expect(azureCheckApplies({ serverCloud: "hetzner" }, true)).toBe(false);
	});
});
