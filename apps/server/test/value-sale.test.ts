import { describe, expect, test } from "bun:test";

import { ApiHttpError } from "../src/lib/errors";
import {
	type ValueSaleDeps,
	valueServerFields,
} from "../src/services/value-sale";

/**
 * Issue #99: a new server bought as Value. It is checked before any Polar
 * call: the plan has a Value offer in the location, the platform sells
 * Value (subscriptions, its Polar product), and Spot capacity is in stock
 * there; a sold-out Value answers 409 `value_sold_out` so the deploy page
 * offers Performance.
 */

const deps = (
	options: {
		inStock?: boolean;
		mode?: "subscription" | "usage";
		product?: string | null;
		value?: boolean;
	} = {}
): ValueSaleDeps & { asked: string[] } => {
	const asked: string[] = [];
	return {
		asked,
		billing: {
			mode: options.mode ?? "subscription",
			productIdForServer: () =>
				options.product === undefined ? "prod_spark_value" : options.product,
		} as unknown as ValueSaleDeps["billing"],
		valueCapacity:
			options.value === false
				? null
				: {
						spotSizeFor: (offer, location) => {
							asked.push(`${offer.planId}@${location}`);
							return Promise.resolve(
								(options.inStock ?? true) ? (offer.spotSizes[0] ?? null) : null
							);
						},
					},
	};
};

const SMALL = {
	capacityTier: "value" as const,
	location: "southeastasia" as const,
	planId: "spark",
};

const failure = async (promise: Promise<unknown>) => {
	const error = await promise.catch((caught: unknown) => caught);
	expect(error).toBeInstanceOf(ApiHttpError);
	return error as ApiHttpError;
};

describe("valueServerFields (issue #99)", () => {
	test("no Value tier asked: no fields, and no stock check", async () => {
		const value = deps();
		expect(
			await valueServerFields(value, { ...SMALL, capacityTier: undefined })
		).toEqual({});
		expect(
			await valueServerFields(value, { ...SMALL, capacityTier: "performance" })
		).toEqual({});
		expect(value.asked).toEqual([]);
	});

	test("in stock: the server is Value on the Spot size", async () => {
		const value = deps();
		expect(await valueServerFields(value, SMALL)).toEqual({
			capacityTier: "value",
			valueCapacity: {
				evictedAt: null,
				evictions: 0,
				size: "Standard_D2als_v6",
				source: "azure-spot",
			},
		});
		expect(value.asked).toEqual(["spark@southeastasia"]);
	});

	test("sold out: 409 capacity_unavailable with value_sold_out", async () => {
		const error = await failure(
			valueServerFields(deps({ inStock: false }), SMALL)
		);
		expect(error.status).toBe(409);
		expect(error.code).toBe("capacity_unavailable");
		expect(error.details).toEqual({
			location: "southeastasia",
			planId: "spark",
			reason: "value_sold_out",
		});
		expect(error.message).toContain("Performance");
	});

	test("not offered: a plan without Value, a trial, or usage billing", async () => {
		for (const [value, input] of [
			[deps(), { ...SMALL, planId: "blaze" }],
			[deps(), { ...SMALL, trial: true }],
			[deps({ mode: "usage" }), SMALL],
		] as const) {
			const error = await failure(valueServerFields(value, input));
			expect(error.status).toBe(400);
			expect(error.message).toContain("Value is not offered");
			expect(value.asked).toEqual([]);
		}
	});

	test("not for sale right now: no Polar product, or no stock check on this API", async () => {
		for (const value of [deps({ product: null }), deps({ value: false })]) {
			const error = await failure(valueServerFields(value, SMALL));
			expect(error.status).toBe(400);
			expect(error.message).toContain("not available for purchase");
		}
	});
});
