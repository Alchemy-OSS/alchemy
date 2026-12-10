import { afterEach, describe, expect, it } from "bun:test";
import { PRICE_ZONES } from "@alchemy/shared/locations";
import {
	currentOpenLocations,
	installOpenLocations,
} from "@alchemy/shared/open-locations";
import { EU_LOCATIONS, SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";

import { runningMeterKey } from "../src/price-watch/polar-catalog";
import {
	meteredZonesOf,
	refreshOpenLocations,
	zoneBillingOf,
} from "../src/services/open-locations";

const catalogIds = (keys: string[]) => {
	let reads = 0;
	return {
		all: () => {
			reads += 1;
			return Promise.resolve(
				new Map(keys.map((key) => [key, `id_${key}`]))
			);
		},
		reads: () => reads,
	};
};

/** The running meter keys of every sellable plan in a zone. */
const runningMeters = (zone: "sin" | "us") =>
	SELLABLE_PLAN_LIST.map((plan) =>
		runningMeterKey(plan.id, PRICE_ZONES[zone])
	);

afterEach(() => {
	installOpenLocations(EU_LOCATIONS);
});

describe("open locations on the API", () => {
	it("opens only Europe when OPEN_PRICE_ZONES is empty, without reading Polar ids", async () => {
		const ids = catalogIds([]);
		const open = await refreshOpenLocations(
			{ billingMode: "usage", openPriceZones: [], polarProducts: {} },
			ids
		);
		expect(open).toEqual(["fsn1", "hel1", "nbg1"]);
		expect(ids.reads()).toBe(0);
	});

	it("subscription billing opens a listed zone once every plan has its zone product", async () => {
		const products = Object.fromEntries(
			SELLABLE_PLAN_LIST.map((plan) => [
				`${plan.polarSlug}-sin`,
				`prod_${plan.id}`,
			])
		);
		const open = await refreshOpenLocations(
			{
				billingMode: "subscription",
				openPriceZones: ["sin", "us"],
				polarProducts: products,
			},
			catalogIds([])
		);
		expect(open).toEqual(["fsn1", "hel1", "nbg1", "sin"]);
		expect(currentOpenLocations()).toEqual(open);
	});

	it("usage billing opens a listed zone once its running meters are in polar_catalog", async () => {
		const config = {
			billingMode: "usage" as const,
			openPriceZones: ["us" as const, "sin" as const],
			polarProducts: {},
		};
		const someMeters = catalogIds(runningMeters("us").slice(1));
		expect(await refreshOpenLocations(config, someMeters)).toEqual([
			"fsn1",
			"hel1",
			"nbg1",
		]);
		expect(
			await refreshOpenLocations(config, catalogIds(runningMeters("us")))
		).toEqual(["ash", "fsn1", "hel1", "hil", "nbg1"]);
	});

	it("builds the billing view from the config", () => {
		const keys = new Set(runningMeters("sin"));
		expect(meteredZonesOf(["us", "sin"], keys)).toEqual(["sin"]);
		expect(
			zoneBillingOf(
				{
					billingMode: "disabled",
					openPriceZones: ["us"],
					polarProducts: { spark: "prod_spark" },
				},
				keys
			)
		).toEqual({
			meteredZones: [],
			mode: "disabled",
			openZones: ["us"],
			planSlugs: SELLABLE_PLAN_LIST.map((plan) => plan.polarSlug),
			products: { spark: "prod_spark" },
		});
	});
});
