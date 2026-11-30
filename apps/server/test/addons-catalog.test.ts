import { afterEach, describe, expect, test } from "bun:test";
import { ADDON_CATALOG } from "@alchemy/shared/addon-catalog";
import { ADDON_PRICES } from "@alchemy/shared/addon-prices";

import {
	addonCatalogAnswer,
	offeredAddonIds,
	registerAddonStatus,
	serverAddons,
} from "../src/addons";
import { staticIpAddonOffered } from "../src/addons/static-ip";
import type { AddonCatalogConfig } from "../src/addons/types";

const BASE: AddonCatalogConfig = {
	backupS3: null,
	billingMode: "usage",
	dnsZone: null,
	polarProducts: {},
	stableIp: true,
};
const WITH_SERVICES: AddonCatalogConfig = {
	...BASE,
	backupS3: {} as NonNullable<AddonCatalogConfig["backupS3"]>,
	dnsZone: "play.example.test",
};

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) {
		cleanup();
	}
});

function entryOf(config: AddonCatalogConfig, id: string) {
	const entry = addonCatalogAnswer(config).find((item) => item.id === id);
	if (!entry) {
		throw new Error(`missing ${id}`);
	}
	return entry;
}

describe("catalog answer (addonCatalog)", () => {
	test("lists every catalog entry in catalog order", () => {
		expect(addonCatalogAnswer(BASE).map((entry) => entry.id)).toEqual(
			ADDON_CATALOG.map((entry) => entry.id)
		);
	});

	test("offers a switched add-on exactly when its handler sells it", () => {
		const configs: AddonCatalogConfig[] = [
			BASE,
			{ ...BASE, stableIp: false },
			{ ...BASE, billingMode: "subscription" },
			{
				...BASE,
				billingMode: "subscription",
				polarProducts: { "static-ip": "prod_ip" },
			},
		];
		for (const config of configs) {
			expect(entryOf(config, "static-ip").offered).toBe(
				staticIpAddonOffered(config)
			);
		}
	});

	test("never offers a planned add-on, whatever the platform has", () => {
		for (const entry of addonCatalogAnswer(WITH_SERVICES)) {
			if (entry.status === "planned") {
				expect(entry.offered).toBe(false);
			}
		}
	});

	test("shows included entries as provided only when the service behind them is set up", () => {
		for (const id of [
			"server-address",
			"custom-domain",
			"offsite-backup-copies",
		]) {
			expect(entryOf(BASE, id).offered).toBe(false);
			expect(entryOf(WITH_SERVICES, id)).toMatchObject({
				included: true,
				offered: true,
				payWith: [],
			});
			expect(entryOf(WITH_SERVICES, id).priceMonthlyCents).toBeUndefined();
		}
		expect(
			entryOf({ ...BASE, dnsZone: "z.example.test" }, "offsite-backup-copies")
				.offered
		).toBe(false);
	});

	test("sends the price file's numbers and the credits price for sold entries", () => {
		const mysql = entryOf(BASE, "database-mysql");
		expect(mysql).toMatchObject({
			creditsMonthly: ADDON_PRICES["database-mysql"].monthlyCents,
			payWith: ["plan", "credits"],
			priceMonthlyCents: ADDON_PRICES["database-mysql"].monthlyCents,
			unit: "database",
		});
		expect(entryOf(BASE, "static-ip")).toMatchObject({
			creditsMonthly: 499,
			priceHourlyCents: 0.7,
			priceMonthlyCents: 499,
		});
	});
});

describe("registerAddonStatus", () => {
	test("refuses ids that are not sold add-ons, handler add-ons and a second source", () => {
		const source = { status: () => ({ on: false }) };
		expect(() => registerAddonStatus("fastdl", source)).toThrow();
		expect(() => registerAddonStatus("custom-domain", source)).toThrow();
		expect(() => registerAddonStatus("static-ip", source)).toThrow();
		cleanups.push(registerAddonStatus("database-mysql", source));
		expect(() => registerAddonStatus("database-mysql", source)).toThrow();
	});

	test("adds the add-on to a server's answer after the handler add-ons, with its count", () => {
		const before = serverAddons({ staticIp: true }, ["static-ip"]);
		cleanups.push(
			registerAddonStatus("database-mysql", {
				offered: () => true,
				status: (server) => ({
					count: (server as { databaseCount?: number }).databaseCount ?? 0,
					on: true,
				}),
			})
		);
		const record = { databaseCount: 2, staticIp: true } as never;
		const after = serverAddons(record, offeredAddonIds(BASE));
		// The handler add-ons answer exactly as before.
		expect(after.slice(0, before.length)).toEqual(
			serverAddons({ staticIp: true }, offeredAddonIds(BASE)).slice(
				0,
				before.length
			)
		);
		expect(after.at(-1)).toEqual({
			// Still "planned" in the catalog: not sold yet, so not available.
			available: false,
			id: "database-mysql",
			on: true,
			pending: false,
			quantity: 2,
		});
		expect(offeredAddonIds(BASE)).not.toContain("database-mysql");
		expect(entryOf(BASE, "database-mysql").offered).toBe(false);
	});

	test("removing the source takes the add-on out of the answer", () => {
		const remove = registerAddonStatus("website", {
			status: () => ({ on: false }),
		});
		expect(serverAddons({}, []).some((entry) => entry.id === "website")).toBe(
			true
		);
		remove();
		expect(serverAddons({}, []).some((entry) => entry.id === "website")).toBe(
			false
		);
	});
});
