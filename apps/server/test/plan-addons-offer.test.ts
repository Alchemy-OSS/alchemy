import { describe, expect, it } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { ApiHttpError } from "../src/lib/errors";
import {
	planAddonOffered,
	planAddonsOffered,
} from "../src/services/plan-addons-offer";
import {
	CALLER,
	FakeStore,
	fakeServer,
	GB,
	PERIOD_END,
	SERVER_CENTS,
	setup,
} from "./helpers/plan-addons-fakes";

const SERVER = { location: "hel1", planId: "spark" } as const;

describe("planAddonOffered", () => {
	const products = {
		"extra-memory": "prod_mem",
		"extra-server-spark": "prod_srv",
	};

	it("sells nothing with billing off, whatever is configured", () => {
		const config = {
			billingMode: "disabled" as const,
			polarLiveAddonMeters: ["extra_memory"],
			polarProducts: products,
		};
		expect(planAddonOffered(config, "extra-memory", SERVER)).toBe(false);
		expect(planAddonOffered(config, "extra-servers", SERVER)).toBe(false);
		expect(planAddonsOffered(config)).toBe(false);
	});

	it("needs the Polar product of the add-on with subscription billing", () => {
		const config = {
			billingMode: "subscription" as const,
			polarLiveAddonMeters: [],
			polarProducts: products,
		};
		expect(planAddonOffered(config, "extra-memory", SERVER)).toBe(true);
		expect(planAddonOffered(config, "extra-servers", SERVER)).toBe(true);
		// No extra-server product for the US zone.
		expect(
			planAddonOffered(config, "extra-servers", {
				location: "ash",
				planId: "spark",
			})
		).toBe(false);
		expect(planAddonsOffered(config)).toBe(true);
		expect(
			planAddonsOffered({ ...config, polarProducts: { spark: "prod_plan" } })
		).toBe(false);
	});

	it("sells extra memory by the hour once its meter is live, never extra servers", () => {
		const config = {
			billingMode: "usage" as const,
			polarLiveAddonMeters: ["extra_memory"],
			polarProducts: products,
		};
		expect(planAddonOffered(config, "extra-memory", SERVER)).toBe(true);
		expect(planAddonOffered(config, "extra-servers", SERVER)).toBe(false);
		expect(planAddonsOffered(config)).toBe(true);
		expect(planAddonsOffered({ ...config, polarLiveAddonMeters: [] })).toBe(
			false
		);
	});
});

describe("PlanAddonsService: what is sold", () => {
	const notSold = (addonId: string) => addonId !== "extra-servers";

	it("refuses an add-on the platform does not sell, before any payment", async () => {
		const { paid, service } = setup({ offered: notSold });
		const error = await service
			.quote(fakeServer(), { extraMemoryGb: 0, extraServers: 1 })
			.catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(ApiHttpError);
		expect((error as ApiHttpError).code).toBe("plan_addon_not_offered");
		expect((error as ApiHttpError).message).toContain("Spark plan in");
		expect(paid.calls).toEqual([]);
	});

	it("reports what is offered in the state, and still lets a held one be removed", async () => {
		const store = new FakeStore({
			extraServers: 1,
			serversPeriodEnd: PERIOD_END,
			serversSubscriptionId: "sub_s",
		});
		const { paid, service } = setup({ offered: notSold, store });
		const state = await service.state(fakeServer());
		expect(state.extraMemory.offered).toBe(true);
		expect(state.extraServers.offered).toBe(false);
		expect(state.extraServers.available).toBe(false);
		const refund = Math.round(-SERVER_CENTS * 0.5);
		await service.apply(
			fakeServer({ status: "hibernated" }),
			{ acceptedDueNowCents: refund, extraMemoryGb: 0, extraServers: 0 },
			CALLER
		);
		expect(paid.calls).toEqual([["end", "sub_s", -refund]]);
	});

	it("with billing off sells nothing at all", async () => {
		const { paid, service } = setup({ mode: "disabled", offered: () => false });
		const state = await service.state(
			fakeServer({ billing: { mode: "free" } })
		);
		expect(state.extraMemory.available).toBe(false);
		expect(state.extraServers.available).toBe(false);
		const error = await service
			.apply(
				fakeServer({ billing: { mode: "free" } }),
				{ acceptedDueNowCents: 0, extraMemoryGb: 1, extraServers: 0 },
				CALLER
			)
			.catch((cause: unknown) => cause);
		expect((error as ApiHttpError).code).toBe("plan_addon_not_offered");
		expect(paid.calls).toEqual([]);
	});
});

describe("PlanAddonsService: room in the region", () => {
	const full = () =>
		Promise.reject(
			new ApiHttpError(
				409,
				"capacity_unavailable",
				"The Spark plan is sold out in Helsinki"
			)
		);

	it("refuses an extra server when the region is full, before charging", async () => {
		const checked: GameServerDoc[] = [];
		const { paid, service, store } = setup({
			assertRoom: (server) => {
				checked.push(server);
				return full();
			},
		});
		const error = await service
			.apply(
				fakeServer(),
				{
					acceptedDueNowCents: SERVER_CENTS,
					extraMemoryGb: 0,
					extraServers: 1,
				},
				CALLER
			)
			.catch((cause: unknown) => cause);
		expect((error as ApiHttpError).code).toBe("capacity_unavailable");
		expect(checked).toHaveLength(1);
		expect(paid.calls).toEqual([]);
		expect(store.record.serversCheckoutId).toBeNull();
	});

	it("does not check room for memory or for removing servers", async () => {
		let checks = 0;
		const store = new FakeStore({
			extraServers: 2,
			serversPeriodEnd: PERIOD_END,
			serversSubscriptionId: "sub_s",
		});
		const { service } = setup({
			assertRoom: () => {
				checks += 1;
				return full();
			},
			store,
		});
		await service.quote(fakeServer(), { extraMemoryGb: 1, extraServers: 2 });
		await service.quote(fakeServer(), { extraMemoryGb: 0, extraServers: 1 });
		expect(checks).toBe(0);
		const quote = await service.quote(fakeServer(), {
			extraMemoryGb: 1,
			extraServers: 2,
		});
		expect(quote.dueNowCents).toBe(GB);
	});
});
