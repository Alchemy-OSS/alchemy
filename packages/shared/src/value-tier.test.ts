import { describe, expect, test } from "bun:test";
import { AZURE_SIZE_SPECS } from "./azure-sizes";
import { AZURE_LOCATION_IDS } from "./locations";
import { PLANS } from "./plans";
import { saleFeeCents } from "./sale-fees";
import {
	AZURE_SPOT_HOURLY_USD,
	isValueInStock,
	TIER_COPY,
	tierPlanName,
	VALUE_OFFER_LIST,
	VALUE_OFFERS,
	valueFloorCheck,
	valueMonthlyCostCents,
	valueOfferDto,
	valueOfferFor,
	valueOfferIn,
	valuePlan,
	valueSoldWith,
} from "./value-tier";

const APOLOGY = /sorry|unfortunately|apolog/i;

describe("Value offers", () => {
	test("Small and Medium only, cheaper than their Performance plans", () => {
		expect(VALUE_OFFER_LIST.map((offer) => offer.planId)).toEqual([
			"spark",
			"ember",
		]);
		for (const offer of VALUE_OFFER_LIST) {
			expect(offer.priceMonthlyCents).toBeLessThan(
				PLANS[offer.planId].priceMonthlyCents
			);
			expect(offer.polarSlug).toBe(`${PLANS[offer.planId].polarSlug}-value`);
		}
		expect(valueOfferFor("blaze")).toBeNull();
		expect(valueOfferFor("nope")).toBeNull();
	});

	test("every Value size has the plan's memory and the offer's vCPU", () => {
		for (const offer of VALUE_OFFER_LIST) {
			const plan = PLANS[offer.planId];
			for (const size of [...offer.spotSizes, offer.regularSize]) {
				expect(AZURE_SIZE_SPECS[size]).toEqual({
					memoryMb: plan.memoryMb,
					vcpu: offer.vcpu,
				});
			}
		}
	});

	test("every Spot size has a price in every Azure region", () => {
		for (const offer of VALUE_OFFER_LIST) {
			for (const size of offer.spotSizes) {
				for (const region of AZURE_LOCATION_IDS) {
					expect(AZURE_SPOT_HOURLY_USD[size]?.[region]).toBeGreaterThan(0);
				}
			}
		}
	});

	test("Azure regions only", () => {
		expect(valueOfferIn("spark", "westus2")?.planId).toBe("spark");
		expect(valueOfferIn("spark", "fsn1")).toBeNull();
		expect(valueOfferIn("titan", "westus2")).toBeNull();
	});

	test("the Value plan keeps memory and storage and takes the Value price", () => {
		const offer = VALUE_OFFERS.spark;
		if (!offer) {
			throw new Error("no Small Value offer");
		}
		const plan = valuePlan(PLANS.spark, offer);
		expect(plan.name).toBe("Value Small");
		expect(plan.priceMonthlyCents).toBe(offer.priceMonthlyCents);
		expect(plan.memoryMb).toBe(PLANS.spark.memoryMb);
		expect(plan.volumeGb).toBe(PLANS.spark.volumeGb);
		expect(valueOfferDto(offer)).toEqual({
			memoryMb: PLANS.spark.memoryMb,
			name: "Value Small",
			planId: "spark",
			priceMonthlyCents: offer.priceMonthlyCents,
			vcpu: 2,
			volumeGb: PLANS.spark.volumeGb,
		});
		expect(tierPlanName(PLANS.ember, "performance")).toBe("Performance Medium");
	});

	test("subscription billing only", () => {
		expect(valueSoldWith("subscription")).toBe(true);
		expect(valueSoldWith("usage")).toBe(false);
		expect(valueSoldWith("disabled")).toBe(false);
	});

	test("the copy is positive (no apology)", () => {
		for (const copy of Object.values(TIER_COPY)) {
			expect(copy.line).not.toMatch(APOLOGY);
		}
	});
});

describe("Value floor", () => {
	test("on the Azure credit the floor is the fees of a sale", () => {
		for (const offer of VALUE_OFFER_LIST) {
			for (const region of AZURE_LOCATION_IDS) {
				const check = valueFloorCheck(offer, region, true);
				expect(check.cashCostCents).toBe(0);
				expect(check.feesCents).toBe(saleFeeCents(offer.priceMonthlyCents));
				expect(check.ok).toBe(true);
				expect(check.listCostCents).toBeGreaterThan(0);
			}
		}
	});

	test("off the credit an offer below its list cost stops selling", () => {
		const offer = VALUE_OFFERS.spark;
		if (!offer) {
			throw new Error("no Small Value offer");
		}
		const check = valueFloorCheck(offer, "westus2", false);
		expect(check.cashCostCents).toBe(check.listCostCents ?? -1);
		expect(check.ok).toBe(!check.belowList);
	});

	test("the list cost after an eviction is the regular size's", () => {
		const offer = VALUE_OFFERS.ember;
		if (!offer) {
			throw new Error("no Medium Value offer");
		}
		const spot = valueMonthlyCostCents(offer, "westus2", "azure-spot");
		const regular = valueMonthlyCostCents(offer, "westus2", "azure-regular");
		expect(spot).not.toBeNull();
		expect(regular).not.toBeNull();
		expect(regular ?? 0).toBeGreaterThan(spot ?? 0);
	});
});

describe("isValueInStock", () => {
	test("reads the stock answer", () => {
		const stock = {
			stock: [
				{
					inStock: true,
					location: "westus2" as const,
					planId: "spark" as const,
				},
				{
					inStock: false,
					location: "eastus" as const,
					planId: "spark" as const,
				},
			],
		};
		expect(isValueInStock(stock, "spark", "westus2")).toBe(true);
		expect(isValueInStock(stock, "spark", "eastus")).toBe(false);
		expect(isValueInStock(stock, "ember", "westus2")).toBe(false);
		expect(isValueInStock(null, "spark", "westus2")).toBe(false);
	});
});
