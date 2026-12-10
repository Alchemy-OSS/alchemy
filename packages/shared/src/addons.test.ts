import { describe, expect, it } from "bun:test";

import {
	ADDON_METER_STATES,
	ADDONS,
	addonForMeterState,
	addonOfferedOnServer,
	getAddon,
	ServerAddonDtoSchema,
	STATIC_IP_ADDON,
} from "./addons";
import { GameServerDtoSchema } from "./api";
import {
	getPlan,
	STATIC_IP_ADDON as PLANS_STATIC_IP_ADDON,
	subscriptionMonthlyCents,
	UsageMeterStateSchema,
	usageRateCents,
} from "./plans";

describe("add-on catalog", () => {
	it("keeps the Static IP add-on byte for byte as before the catalog", () => {
		// The values `plans.ts` exported before the catalog existed.
		expect(STATIC_IP_ADDON).toEqual({
			id: "static-ip",
			name: "Static IP + wake-on-connect",
			polarSlug: "static-ip",
			priceHourlyCents: 0.7,
			priceMonthlyCents: 499,
		});
		expect(PLANS_STATIC_IP_ADDON).toBe(STATIC_IP_ADDON);
	});

	it("lists Static IP as its first entry", () => {
		expect(ADDONS.map((addon) => addon.id)).toEqual([
			"static-ip",
			"extra-storage",
		]);
		const entry = getAddon("static-ip");
		expect(entry).toMatchObject({
			meterState: "static_ip",
			notOfferedOn: ["trial"],
			permission: "billing",
			polarSlug: STATIC_IP_ADDON.polarSlug,
			priceHourlyCents: STATIC_IP_ADDON.priceHourlyCents,
			priceMonthlyCents: STATIC_IP_ADDON.priceMonthlyCents,
		});
		expect(entry?.description.endsWith(".")).toBe(true);
		expect(getAddon("fastdl")).toBeUndefined();
	});

	it("pins the usage meter state existing Polar meters filter on", () => {
		// Existing states keep their place; the add-ons paid with the plan follow.
		expect(ADDON_METER_STATES).toEqual([
			"static_ip",
			"extra_storage",
			"database_mysql",
			"database_postgres",
			"database_redis",
			"website",
			"backup_storage",
			"discord_bot",
			"voice_mumble",
			"priority_support",
			"extra_memory",
		]);
		expect(UsageMeterStateSchema.options.slice(0, 4)).toEqual([
			"running",
			"hibernated",
			"static_ip",
			"extra_storage",
		]);
		expect(UsageMeterStateSchema.options).toEqual([
			"running",
			"hibernated",
			...ADDON_METER_STATES,
		]);
		expect(addonForMeterState("static_ip")?.id).toBe("static-ip");
		expect(addonForMeterState("running")).toBeUndefined();
	});

	it("prices meter states as before", () => {
		const plan = getPlan("spark");
		expect(plan).toBeDefined();
		if (!plan) {
			return;
		}
		expect(usageRateCents(plan, "static_ip")).toBe(0.7);
		expect(usageRateCents(plan, "running")).toBe(plan.priceHourlyCents);
		expect(usageRateCents(plan, "hibernated")).toBe(
			plan.priceHibernatedHourlyCents
		);
		expect(subscriptionMonthlyCents(plan, { staticIp: true })).toBe(
			plan.priceMonthlyCents + 499
		);
		expect(subscriptionMonthlyCents(plan, { staticIp: false })).toBe(
			plan.priceMonthlyCents
		);
	});

	it("never offers Static IP on a trial server", () => {
		const entry = getAddon("static-ip");
		if (!entry) {
			throw new Error("missing static-ip");
		}
		expect(addonOfferedOnServer(entry, { trial: true })).toBe(false);
		expect(addonOfferedOnServer(entry, { trial: false })).toBe(true);
	});

	it("accepts add-on ids it does not know (old clients, newer API)", () => {
		expect(
			ServerAddonDtoSchema.safeParse({
				available: true,
				id: "some-later-addon",
				on: false,
				pending: false,
			}).success
		).toBe(true);
		const shape = GameServerDtoSchema.shape.addons;
		expect(shape.safeParse(undefined).success).toBe(true);
	});
});
