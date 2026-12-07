import { afterEach, describe, expect, test } from "bun:test";
import {
	ADDON_CATALOG,
	RELEASED_ADDON_CATALOG,
} from "@alchemy/shared/addon-catalog";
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
	test("lists every released catalog entry in catalog order, never a planned one", () => {
		const ids = addonCatalogAnswer(BASE).map((entry) => entry.id);
		expect(ids).toEqual(RELEASED_ADDON_CATALOG.map((entry) => entry.id));
		for (const entry of ADDON_CATALOG) {
			expect(ids.includes(entry.id)).toBe(entry.status === "available");
		}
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

	test("sends the price file's numbers for sold entries; no credits while credits are hidden", () => {
		expect(entryOf(BASE, "static-ip")).toMatchObject({
			payWith: ["plan"],
			priceHourlyCents: ADDON_PRICES["static-ip"].hourlyCents,
			priceMonthlyCents: 499,
		});
		for (const entry of addonCatalogAnswer(WITH_SERVICES)) {
			expect(entry.creditsMonthly).toBeUndefined();
			expect(entry.payWith).not.toContain("credits");
		}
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

	test("a source of an unreleased add-on is never named in a server's answer", () => {
		const record = { databaseCount: 2, staticIp: true } as never;
		const before = serverAddons(record, offeredAddonIds(BASE));
		cleanups.push(
			registerAddonStatus("database-mysql", {
				offered: () => true,
				status: (server) => ({
					count: (server as { databaseCount?: number }).databaseCount ?? 0,
					on: true,
				}),
			})
		);
		// Still "planned" in the catalog: hidden, so the answer is unchanged.
		expect(serverAddons(record, offeredAddonIds(BASE))).toEqual(before);
		expect(
			serverAddons(record, offeredAddonIds(BASE)).some(
				(entry) => entry.id === "database-mysql"
			)
		).toBe(false);
		expect(offeredAddonIds(BASE)).not.toContain("database-mysql");
		expect(
			addonCatalogAnswer(BASE).some((entry) => entry.id === "database-mysql")
		).toBe(false);
	});

	test("removing the source frees the id for a new one", () => {
		const source = { status: () => ({ on: false }) };
		const remove = registerAddonStatus("website", source);
		expect(() => registerAddonStatus("website", source)).toThrow();
		remove();
		cleanups.push(registerAddonStatus("website", source));
		expect(serverAddons({}, []).some((entry) => entry.id === "website")).toBe(
			false
		);
	});
});
