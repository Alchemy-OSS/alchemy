import { describe, expect, it } from "bun:test";

import { ADDON_CATALOG, getCatalogEntry } from "./addon-catalog";
import {
	ACCOUNT_ADDON_METERS,
	accountAddonMeter,
	PLAN_ADDON_METERS,
	SERVER_ADDON_METERS,
	serverAddonMeter,
} from "./addon-meters";
import {
	ADDON_PRICES,
	addonHourlyCents,
	EXTRA_MEMORY_PRICE,
} from "./addon-prices";
import { ADDON_METER_STATES, ADDONS, addonMeterHourlyCents } from "./addons";
import { getPlan, usageRateCents } from "./plans";

describe("add-on meters", () => {
	it("meters every sold add-on paid with the plan exactly once", () => {
		const handled = ADDONS.map((addon) => addon.id as string);
		const metered = [
			...handled,
			...SERVER_ADDON_METERS.map((meter) => meter.id),
			...ACCOUNT_ADDON_METERS.map((meter) => meter.id),
		];
		const sold = ADDON_CATALOG.filter(
			(entry) => !entry.included && entry.payWith.includes("plan")
		).map((entry) => entry.id);
		// Nothing paid with the plan is left without a line on the bill.
		expect([...metered].sort()).toEqual([...sold].sort());
		expect(new Set(metered).size).toBe(metered.length);
	});

	it("puts server and account add-ons on the matching meter", () => {
		for (const meter of SERVER_ADDON_METERS) {
			expect(getCatalogEntry(meter.id)?.scope).toBe("server");
		}
		for (const meter of ACCOUNT_ADDON_METERS) {
			expect(getCatalogEntry(meter.id)?.scope).toBe("account");
		}
		expect(serverAddonMeter("database-mysql")?.recordKey).toBe("DatabaseMysql");
		expect(serverAddonMeter("priority-support")).toBeUndefined();
		expect(accountAddonMeter("priority-support")?.meterState).toBe(
			"priority_support"
		);
		expect(accountAddonMeter("database-mysql")).toBeUndefined();
	});

	it("gives each meter its own state and usage record fields", () => {
		expect(new Set(ADDON_METER_STATES).size).toBe(ADDON_METER_STATES.length);
		const keys = SERVER_ADDON_METERS.map((meter) => meter.recordKey);
		// Static IP and extra storage already own these record keys.
		expect([...keys, "StaticIp", "ExtraStorage"]).toHaveLength(
			new Set([...keys, "StaticIp", "ExtraStorage"]).size
		);
	});

	it("bills each meter state at the price file's hourly price per unit", () => {
		const plan = getPlan("spark");
		if (!plan) {
			throw new Error("missing spark plan");
		}
		const mysqlHourly = addonHourlyCents(ADDON_PRICES["database-mysql"]);
		expect(addonMeterHourlyCents("database_mysql")).toBe(mysqlHourly);
		expect(usageRateCents(plan, "database_mysql")).toBe(mysqlHourly);
		expect(addonMeterHourlyCents("priority_support")).toBe(
			addonHourlyCents(ADDON_PRICES["priority-support"])
		);
		// Handler add-ons keep their own price; unknown states cost nothing.
		expect(addonMeterHourlyCents("static_ip")).toBe(0.7);
		expect(addonMeterHourlyCents("no_such_state")).toBe(0);
	});

	it("bills extra memory per GB hour at US$5.49 / 730, on its own record fields", () => {
		expect(PLAN_ADDON_METERS.map((meter) => meter.id)).toEqual([
			"extra-memory",
		]);
		expect(addonMeterHourlyCents("extra_memory")).toBe(
			EXTRA_MEMORY_PRICE.monthlyCents / 730
		);
		expect(ADDON_METER_STATES).toContain("extra_memory");
		// Not a catalog add-on: the catalog meter list stays unchanged.
		expect(serverAddonMeter("extra-memory")).toBeUndefined();
		const keys = [
			...SERVER_ADDON_METERS.map((meter) => meter.recordKey),
			...PLAN_ADDON_METERS.map((meter) => meter.recordKey),
			"StaticIp",
			"ExtraStorage",
		];
		expect(new Set(keys).size).toBe(keys.length);
	});
});
