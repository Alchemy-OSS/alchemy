import { describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { type AddonDefinition, getAddon } from "@alchemy/shared/addons";
import { PLANS } from "@alchemy/shared/plans";

import { METERED_ADDONS } from "../src/billing/metered-addons";
import { BillingService } from "../src/billing/service";
import { MAX_METERED_MINUTES, meterAdvance } from "../src/billing/usage";
import { capSplit, knownPrice, sliceCaps } from "../src/billing/usage-cap";
import {
	STALE_USAGE_KEY,
	type StaleUsage,
	staleUsageAlert,
} from "../src/billing/usage-stale";
import { errorUsageState } from "../src/billing/usage-state";
import type { JobQueue } from "../src/provisioner/queue";
import type { ServerStore } from "../src/services/server-store";

/**
 * Money review #3 and #4 (no database): the monthly cap split, `error`
 * servers billed by their resources, no minutes dropped after a long gap
 * and the alert about unsent usage. The Mongo side is in
 * `usage-billing-mongo.test.ts`.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const EMBER = PLANS.ember;
/** Cents of `minutes` at Ember's running rate. */
const emberCents = (minutes: number) => (minutes * EMBER.priceHourlyCents) / 60;
function staticIpAddon(): AddonDefinition {
	const addon = getAddon("static-ip");
	if (!addon) {
		throw new Error("The Static IP add-on is missing from the catalog");
	}
	return addon;
}
const STATIC_IP = staticIpAddon();

describe("monthly cap split (money review #3)", () => {
	const advance = {
		addons: [] as string[],
		from: new Date("2026-10-23T10:00:00Z"),
		id: "s:1",
		minutes: 5,
		planId: "ember",
		state: "running" as const,
		userId: "u",
	};

	test("nothing is capped while the month is under the plan price", () => {
		expect(capSplit(advance, undefined)).toEqual({});
		expect(capSplit(advance, { billedCents: emberCents(60) })).toEqual({});
	});

	test("minutes past the plan price are capped, the first ones billed", () => {
		const ledger = {
			billedCents: EMBER.priceMonthlyCents - emberCents(2),
		};
		expect(capSplit(advance, ledger)).toEqual({ running: 3 });
		expect(capSplit(advance, { billedCents: EMBER.priceMonthlyCents })).toEqual(
			{ running: 5 }
		);
	});

	test("a plan change in the month raises the cap for the days on the bigger plan", () => {
		// Blaze for 10 of 31 days, Ember for the rest: the cap is above Ember's.
		const dayPrices: Record<string, number> = {};
		for (let day = 1; day <= 10; day += 1) {
			dayPrices[String(day)] = PLANS.blaze.priceMonthlyCents;
		}
		const cap =
			(10 * PLANS.blaze.priceMonthlyCents + 21 * EMBER.priceMonthlyCents) / 31;
		const ledger = { billedCents: cap - emberCents(1), dayPrices };
		expect(capSplit(advance, ledger)).toEqual({ running: 4 });
		expect(
			capSplit(advance, {
				billedCents: EMBER.priceMonthlyCents,
				dayPrices,
			})
		).toEqual({});
	});

	test("add-ons are capped at their own monthly price, apart from the plan", () => {
		const withIp = { ...advance, addons: [STATIC_IP.id] };
		const ledger = {
			addonCents: { [STATIC_IP.id]: STATIC_IP.priceMonthlyCents },
			billedCents: 0,
		};
		expect(capSplit(withIp, ledger)).toEqual({
			[STATIC_IP.meterState]: 5,
		});
	});

	test("a server without a known plan is capped in full (fails closed)", () => {
		for (const planId of ["gone", null]) {
			expect(capSplit({ ...advance, planId }, { billedCents: 0 })).toEqual({
				running: 5,
			});
			expect(
				capSplit({ ...advance, planId, state: "hibernated" }, undefined)
			).toEqual({ hibernated: 5 });
		}
	});

	test("an add-on without a price is capped in full; the plan is still billed", () => {
		// An add-on paid with the plan: its prices come from the price file.
		const metered = METERED_ADDONS.find((addon) => !getAddon(addon.id));
		if (!metered) {
			throw new Error("No add-on paid with the plan is metered");
		}
		const { meter } = metered;
		const saved = {
			hourly: meter.priceHourlyCents,
			monthly: meter.priceMonthlyCents,
		};
		const withAddon = { ...advance, addons: [metered.id] };
		try {
			expect(capSplit(withAddon, undefined)).toEqual({});
			for (const [hourly, monthly] of [
				[0, saved.monthly],
				[Number.NaN, saved.monthly],
				[saved.hourly, 0],
				[saved.hourly, Number.NaN],
			] as const) {
				meter.priceHourlyCents = hourly;
				meter.priceMonthlyCents = monthly;
				expect(capSplit(withAddon, undefined)).toEqual({
					[metered.state]: 5,
				});
			}
		} finally {
			meter.priceHourlyCents = saved.hourly;
			meter.priceMonthlyCents = saved.monthly;
		}
	});

	test("only a finite price above zero is a known price", () => {
		expect(knownPrice(5.5)).toBe(true);
		for (const cents of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(knownPrice(cents)).toBe(false);
		}
	});

	test("the capped minutes are the last ones of the advance", () => {
		expect(
			sliceCaps([{ minutes: 10 }, { minutes: 60 }, { minutes: 5 }], {
				running: 20,
			})
		).toEqual([{}, { running: 15 }, { running: 5 }]);
		expect(sliceCaps([{ minutes: 5 }], undefined)).toEqual([{}]);
	});
});

describe("usage billing rules (money review #4)", () => {
	test("an error server is billed at what still exists at Hetzner", () => {
		expect(errorUsageState({ hetzner: { serverId: "1", volumeId: "2" } })).toBe(
			"running"
		);
		expect(errorUsageState({ vmCreatedAt: new Date() })).toBe("running");
		expect(
			errorUsageState({ hetzner: { serverId: null, volumeId: "2" } })
		).toBe("hibernated");
		expect(errorUsageState({ hetzner: null })).toBeNull();
	});

	test("a gap longer than the cap is billed in further advances, not dropped", () => {
		const from = new Date("2026-10-01T00:00:00Z");
		const now = new Date(from.getTime() + 10 * DAY_MS);
		const first = meterAdvance(from, now);
		expect(first?.minutes).toBe(MAX_METERED_MINUTES);
		expect(first?.from).toEqual(from);
		const second = first ? meterAdvance(first.to, now) : null;
		expect((first?.minutes ?? 0) + (second?.minutes ?? 0)).toBe(10 * 24 * 60);
		expect(second?.to).toEqual(now);
	});

	test("unsent usage older than 3 days alerts operators once a day", async () => {
		const sent: { key: string }[] = [];
		let stale: StaleUsage = { count: 0, oldest: null };
		const finds: Date[] = [];
		const alert = staleUsageAlert({
			find: (before) => {
				finds.push(before);
				return Promise.resolve(stale);
			},
			send: (event) => {
				sent.push(event);
				return Promise.resolve();
			},
		});
		const now = new Date("2026-12-01T10:00:00Z");
		expect(await alert(now)).toBe(false);
		expect(finds[0]).toEqual(new Date(now.getTime() - 3 * DAY_MS));
		stale = { count: 2, oldest: new Date("2026-11-20T00:00:00Z") };
		expect(await alert(now)).toBe(true);
		expect(await alert(new Date("2026-12-01T20:00:00Z"))).toBe(false);
		expect(await alert(new Date("2026-12-02T00:10:00Z"))).toBe(true);
		expect(sent.map((event) => event.key)).toEqual([
			STALE_USAGE_KEY,
			STALE_USAGE_KEY,
		]);
	});

	test("a failed alert is retried on the next run", async () => {
		let fail = true;
		const alert = staleUsageAlert({
			find: () =>
				Promise.resolve({ count: 1, oldest: new Date("2026-11-20T00:00:00Z") }),
			send: () =>
				fail ? Promise.reject(new Error("smtp down")) : Promise.resolve(),
		});
		const now = new Date("2026-12-01T10:00:00Z");
		await expect(alert(now)).rejects.toThrow("smtp down");
		fail = false;
		expect(await alert(now)).toBe(true);
	});
});

describe("plan changes in usage billing (money review #14)", () => {
	test("an upgrade makes no Polar call: minutes bill at the new rate", async () => {
		const calls: string[] = [];
		const polar = {
			subscriptions: {
				update: () => {
					calls.push("subscriptions.update");
					return Promise.resolve({});
				},
			},
		} as unknown as PolarClient;
		const billing = new BillingService({
			mode: "usage",
			polar,
			products: { blaze: "prod_blaze", ember: "prod_ember" },
			queue: {} as unknown as JobQueue,
			store: {} as unknown as ServerStore,
			successUrl: "https://example.test/done",
		});
		const server = {
			_id: "s1",
			billing: { mode: "usage", subscriptionId: "sub_usage" },
			planId: "ember",
		} as unknown as GameServerDoc;
		expect(await billing.changePlan(server, PLANS.blaze)).toEqual({
			updated: false,
		});
		expect(calls).toEqual([]);
	});
});
