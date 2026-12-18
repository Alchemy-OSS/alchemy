import { describe, expect, test } from "bun:test";

import {
	alchemyProductIds,
	linkedCustomerState,
} from "../src/billing/polar-shared-customer";

/** #89 (L3): a shared Polar customer's state keeps only Alchemy's items. */

const state = {
	activeMeters: [
		{ id: "m_usage", meterId: "meter_usage" },
		{ id: "m_other", meterId: "meter_other" },
	],
	activeSubscriptions: [
		// Alchemy's usage subscription: no server in its metadata.
		{
			id: "sub_usage",
			metadata: {},
			meters: [{ meterId: "meter_usage" }],
			productId: "prod_usage",
		},
		// The other product's, carrying an Alchemy-like metadata key.
		{
			id: "sub_other",
			metadata: { serverId: "srv_1" },
			meters: [{ meterId: "meter_other" }],
			productId: "prod_other",
		},
	],
	grantedBenefits: [{ benefitId: "benefit_other", id: "grant_1" }],
	id: "cus_shared",
};

const polar = {
	customers: { getState: () => Promise.resolve(structuredClone(state)) },
} as never;

describe("the state of a shared Polar customer (#89 L3)", () => {
	test("counts subscriptions and meters by Alchemy's product ids", async () => {
		const products = alchemyProductIds({ ember: "", usage: "prod_usage" });
		const result = await linkedCustomerState(polar, "cus_shared", products);
		expect(result.activeSubscriptions.map((sub) => sub.id)).toEqual([
			"sub_usage",
		]);
		expect(result.activeMeters.map((meter) => meter.id)).toEqual(["m_usage"]);
		expect(result.grantedBenefits).toEqual([]);
		expect(result.id).toBe("cus_shared");
	});

	test("without configured products nothing of the customer counts", async () => {
		const result = await linkedCustomerState(
			polar,
			"cus_shared",
			alchemyProductIds({})
		);
		expect(result.activeSubscriptions).toEqual([]);
		expect(result.activeMeters).toEqual([]);
	});
});
