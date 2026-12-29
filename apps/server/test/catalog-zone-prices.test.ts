import { afterEach, describe, expect, it } from "bun:test";
import type { ClientCapability } from "@alchemy/shared/api";
import { planInLocation } from "@alchemy/shared/location-prices";
import {
	AZURE_LOCATION_IDS,
	isHetznerLocation,
	LAUNCH_LOCATIONS,
	type LocationId,
	priceZoneOf,
	zoneLocationIds,
} from "@alchemy/shared/locations";
import { installOpenLocations } from "@alchemy/shared/open-locations";
import {
	getPlan,
	PLAN_LIST,
	planSellableIn,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import {
	currentPriceBook,
	installPriceBook,
	SEED_PRICE_BOOK,
} from "@alchemy/shared/price-book";
import { planPricesByZone } from "@alchemy/shared/zone-prices";

import {
	planProductSlug,
	productMonthlyCents,
} from "../src/billing/plan-products";
import {
	perMinuteAmount,
	polarCatalogFor,
	runningMeterKey,
} from "../src/price-watch/polar-catalog";
import {
	buildCatalog,
	type CatalogResponse,
	locationsForClient,
} from "../src/routes/catalog";

const OPEN_LISTS: Record<string, readonly LocationId[]> = {
	azure: AZURE_LOCATION_IDS,
	"every Hetzner zone": zoneLocationIds(["eu", "us", "sin"]).filter(
		isHetznerLocation
	),
	launch: LAUNCH_LOCATIONS,
};

afterEach(() => {
	installOpenLocations(LAUNCH_LOCATIONS);
	installPriceBook(SEED_PRICE_BOOK);
});

/** A plan's price in a location, read the way another site reads it. */
function listedPrice(
	catalog: CatalogResponse,
	planId: string,
	location: LocationId
) {
	const zone = catalog.locationPriceZones?.[location];
	const plan = catalog.plans.find(({ id }) => id === planId);
	return zone ? plan?.zonePrices?.[zone] : undefined;
}

/** What the Polar products and meters of the live price book charge. */
function checkoutPrice(planId: string, location: LocationId) {
	const plan = getPlan(planId);
	if (!plan) {
		throw new Error(`No plan ${planId}`);
	}
	const slug = planProductSlug(plan, location, "subscription");
	const book = currentPriceBook();
	const fixed = polarCatalogFor(book, "subscription").products;
	const monthly = fixed.find((product) => product.slug === slug)?.prices[0];
	const metered = polarCatalogFor(book, "usage").products;
	const meterKey = runningMeterKey(plan.id, priceZoneOf(location));
	const usage = metered.find((product) => product.slug === plan.polarSlug);
	const running = usage?.prices.find(
		(price) => price.kind === "metered" && price.meterKey === meterKey
	);
	return {
		monthlyCents: monthly?.kind === "fixed" ? monthly.amountCents : null,
		perMinute: running?.kind === "metered" ? running.unitAmount : null,
		renewalCents: productMonthlyCents(
			{ [slug]: "product" },
			"subscription",
			"product",
			location
		),
	};
}

/** Compares every plan and listed location; returns how many are on sale. */
function comparePrices(catalog: CatalogResponse): number {
	let onSale = 0;
	for (const plan of PLAN_LIST) {
		for (const { id: location } of catalog.locations) {
			const listed = listedPrice(catalog, plan.id, location);
			if (!planSellableIn(plan, location)) {
				expect(listed).toBeUndefined();
				continue;
			}
			onSale += 1;
			const panel = planInLocation(plan, location);
			expect(listed).toEqual({
				priceHourlyCents: panel.priceHourlyCents,
				priceMonthlyCents: panel.priceMonthlyCents,
			});
			expect(checkoutPrice(plan.id, location)).toEqual({
				monthlyCents: panel.priceMonthlyCents,
				perMinute: perMinuteAmount(panel.priceHourlyCents),
				renewalCents: panel.priceMonthlyCents,
			});
		}
	}
	return onSale;
}

describe("catalogue prices per location (#106)", () => {
	for (const [name, open] of Object.entries(OPEN_LISTS)) {
		it(`match the panel and the checkout: ${name}`, () => {
			installOpenLocations(open);
			const catalog = buildCatalog("usage");
			expect(catalog.locations.map(({ id }) => id).sort()).toEqual(
				[...open].sort()
			);
			expect(comparePrices(catalog)).toBeGreaterThan(0);
		});
	}

	it("follow a changed price book", () => {
		installOpenLocations(AZURE_LOCATION_IDS);
		const before = listedPrice(buildCatalog("usage"), "spark", "eastus");
		const spark = SEED_PRICE_BOOK.plans.spark;
		if (!(before && spark)) {
			throw new Error("spark has no price");
		}
		installPriceBook({
			...SEED_PRICE_BOOK,
			plans: {
				...SEED_PRICE_BOOK.plans,
				spark: { ...spark, priceMonthlyCents: spark.priceMonthlyCents * 2 },
			},
			version: SEED_PRICE_BOOK.version + 1,
		});
		const catalog = buildCatalog("usage");
		expect(
			listedPrice(catalog, "spark", "eastus")?.priceMonthlyCents
		).toBeGreaterThan(before.priceMonthlyCents);
		comparePrices(catalog);
	});

	it("list no price for a plan that is no longer sold", () => {
		for (const plan of PLAN_LIST) {
			const zones = Object.keys(planPricesByZone(plan));
			expect(zones.length > 0).toBe(
				SELLABLE_PLAN_LIST.includes(plan) &&
					plan.locations.some((location) => planSellableIn(plan, location))
			);
		}
	});

	it("map only the locations the client is shown", () => {
		installOpenLocations([...LAUNCH_LOCATIONS, "eastus"]);
		const catalog = buildCatalog("usage");
		const older = locationsForClient(catalog, new Set<ClientCapability>());
		expect(older.locationPriceZones).toEqual({ hel1: "eu" });
		const current = locationsForClient(
			catalog,
			new Set<ClientCapability>(["regions-azure"])
		);
		expect(current.locationPriceZones).toEqual({ eastus: "us", hel1: "eu" });
	});
});
