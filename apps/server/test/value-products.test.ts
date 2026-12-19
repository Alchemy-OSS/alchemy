import { describe, expect, test } from "bun:test";

import { valueProductId } from "../src/billing/value-products";

/** Issue #99: a Value server is charged through its Value product only. */
describe("valueProductId (issue #99)", () => {
	const products = {
		ember: "prod_ember",
		"ember-value": "prod_ember_value",
		spark: "prod_spark",
		"spark-value": "prod_spark_value",
	};

	test("the Value product of the plan, with subscription billing", () => {
		expect(valueProductId(products, "subscription", "spark")).toBe(
			"prod_spark_value"
		);
		expect(valueProductId(products, "subscription", "ember")).toBe(
			"prod_ember_value"
		);
	});

	test("never the plan's own product: none configured, no offer, or usage billing", () => {
		expect(valueProductId({ spark: "prod_spark" }, "subscription", "spark")).toBe(
			null
		);
		expect(valueProductId(products, "subscription", "blaze")).toBe(null);
		expect(valueProductId(products, "usage", "spark")).toBe(null);
	});
});
