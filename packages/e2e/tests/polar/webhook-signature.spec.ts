import { expect, test } from "@playwright/test";

import { readDeliveries } from "../../src/polar/run";

// Last by file name: it looks at the webhooks that the other tests caused.
test("the API accepts the signature Polar itself puts on a webhook", () => {
	const deliveries = readDeliveries();
	expect(
		deliveries.length,
		"no webhook arrived: look at the tunnel first"
	).toBeGreaterThan(0);
	expect(
		deliveries.filter(({ resigned }) => resigned).map(({ type }) => type),
		"refused until the relay signed them in the old way"
	).toEqual([]);
});
