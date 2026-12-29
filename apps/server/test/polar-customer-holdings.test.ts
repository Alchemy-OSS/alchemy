import { describe, expect, test } from "bun:test";

import {
	alchemyRunsOn,
	orderedElsewhere,
	runningSubscriptions,
} from "../src/billing/polar-customer-holdings";

interface FakeSubscription {
	id: string;
	metadata: Record<string, unknown>;
	productId: string;
	status: string;
}

/** A Polar client whose subscription list has these pages. */
function polarWith(...pages: FakeSubscription[][]) {
	const requests: unknown[] = [];
	const polar = {
		subscriptions: {
			list: (request: unknown) => {
				requests.push(request);
				return Promise.resolve(pages.map((items) => ({ result: { items } })));
			},
		},
	};
	return { polar: polar as never, requests };
}

function sub(
	id: string,
	productId: string,
	status = "active",
	metadata: Record<string, unknown> = {}
): FakeSubscription {
	return { id, metadata, productId, status };
}

const OURS = new Set(["prod_ember"]);

describe("what runs on a Polar customer (#89)", () => {
	test("lists the subscriptions that have not ended, from every page", async () => {
		const { polar, requests } = polarWith(
			[sub("s1", "prod_ember"), sub("s2", "prod_ember", "canceled")],
			[sub("s3", "prod_other", "past_due"), sub("s4", "prod_other", "unpaid")]
		);
		const running = await runningSubscriptions(polar, { customerId: "p1" });
		expect(running.map(({ id }) => id)).toEqual(["s1", "s3"]);
		expect(requests).toEqual([{ customerId: "p1", limit: 100 }]);
	});

	test("an Alchemy product, or a subscription that names a server, counts as Alchemy's", async () => {
		const runs = (...items: FakeSubscription[]) =>
			alchemyRunsOn(polarWith(items).polar, "p1", OURS);
		expect(await runs(sub("s1", "prod_ember"))).toBe(true);
		expect(
			await runs(sub("s1", "prod_retired", "active", { serverId: "srv1" }))
		).toBe(true);
		expect(await runs(sub("s1", "prod_other"))).toBe(false);
		expect(await runs(sub("s1", "prod_ember", "canceled"))).toBe(false);
	});

	test("an order of another product counts, one without a product does not", async () => {
		const ordered = (...pages: (string | null)[][]) =>
			orderedElsewhere(
				{
					orders: {
						list: () =>
							Promise.resolve(
								pages.map((ids) => ({
									result: { items: ids.map((productId) => ({ productId })) },
								}))
							),
					},
				} as never,
				"p1",
				OURS
			);
		expect(await ordered(["prod_ember", null])).toBe(false);
		expect(await ordered(["prod_ember"], ["prod_other"])).toBe(true);
	});

	test("without configured products the customer counts as in use", async () => {
		const { polar, requests } = polarWith([]);
		expect(await alchemyRunsOn(polar, "p1", new Set())).toBe(true);
		expect(requests).toEqual([]);
	});
});
