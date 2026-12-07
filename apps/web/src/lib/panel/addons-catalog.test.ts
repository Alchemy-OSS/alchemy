/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	ADDON_CATALOG,
	type AddonCatalogEntryDto,
	addonCatalogEntryDto,
	RELEASED_ADDON_CATALOG,
} from "@alchemy/shared/addon-catalog";

import {
	addonActionLabel,
	addonCatalogEntries,
	addonCreditsText,
	addonHref,
	addonPriceText,
	addonStateLabel,
	addonViewState,
	groupAddonsByCategory,
	visibleAddonEntries,
} from "./addons-catalog";

function dto(id: string, offered = true): AddonCatalogEntryDto {
	const entry = ADDON_CATALOG.find((item) => item.id === id);
	if (!entry) {
		throw new Error(`missing ${id}`);
	}
	return addonCatalogEntryDto(entry, offered);
}

describe("add-on state for a server", () => {
	test("planned add-ons are never shown, even when an older API lists them", () => {
		const entries = addonCatalogEntries({
			addonCatalog: [dto("database-mysql"), dto("static-ip")],
		});
		expect(entries.map((entry) => entry.id)).toEqual(["static-ip"]);
	});

	test("the server's own answer decides on, off and not available", () => {
		const entry = dto("static-ip");
		const own = (on: boolean, available: boolean) => ({
			addons: [{ available, id: "static-ip", on, pending: false }],
		});
		expect(addonViewState(entry, own(true, true))).toBe("on");
		expect(addonViewState(entry, own(false, true))).toBe("off");
		expect(addonViewState(entry, own(false, false))).toBe("unavailable");
		// The server's billing cannot carry it: the entry is left out.
		const planType = {
			addons: [
				{
					available: false,
					id: "static-ip",
					on: false,
					pending: false,
					unavailableReason: "plan_type",
				},
			],
		};
		expect(addonViewState(entry, planType)).toBe("plan-type");
		expect(addonActionLabel("plan-type")).toBeNull();
		expect(
			visibleAddonEntries([entry, dto("extra-storage")], planType)
		).toEqual([{ entry: dto("extra-storage"), state: "off" }]);
		expect(addonStateLabel("unavailable")).toBe("Not available");
		// A reason this client does not know reads as not available.
		expect(
			addonViewState(entry, {
				addons: [
					{
						available: false,
						id: "static-ip",
						on: false,
						pending: false,
						unavailableReason: "later_reason",
					},
				],
			})
		).toBe("unavailable");
		// Older APIs without `addons`: the catalog's "offered".
		expect(addonViewState(entry, {})).toBe("off");
		expect(addonViewState(dto("static-ip", false), {})).toBe("unavailable");
	});

	test("a trial server is never offered a sold add-on, but sees what is on", () => {
		const trial = {
			trial: { deletionScheduledAt: null, freeHoursRemaining: 2 },
		};
		expect(addonViewState(dto("static-ip"), trial)).toBe("unavailable");
		expect(
			addonViewState(dto("static-ip"), {
				...trial,
				addons: [
					{ available: false, id: "static-ip", on: true, pending: false },
				],
			})
		).toBe("on");
	});

	test("included entries show as included only where the platform provides them", () => {
		expect(addonViewState(dto("custom-domain", true), {})).toBe("included");
		expect(addonViewState(dto("custom-domain", false), {})).toBe("unavailable");
		// The page leaves out an included service the platform has not set up.
		expect(
			visibleAddonEntries(
				[dto("custom-domain", false), dto("server-address", true)],
				{}
			)
		).toEqual([{ entry: dto("server-address", true), state: "included" }]);
	});
});

describe("price text", () => {
	test("names the price a month and per unit; no credits while credits are hidden", () => {
		const mysql = dto("database-mysql");
		const cents = mysql.priceMonthlyCents ?? 0;
		expect(addonPriceText(mysql)).toBe(
			`$${(cents / 100).toFixed(2)} a month per database`
		);
		expect(mysql.payWith).toEqual(["plan"]);
		expect(mysql.creditsMonthly).toBeUndefined();
		// Even an older API's credits price is not shown.
		expect(
			addonCreditsText({
				...mysql,
				creditsMonthly: cents,
				payWith: ["plan", "credits"],
			})
		).toBeNull();
		expect(addonPriceText(dto("extra-storage"))).toBe("$0.10 a month per GB");
		expect(addonPriceText(dto("static-ip"))).toBe("$4.99 a month");
	});

	test("included entries have no price", () => {
		expect(addonPriceText(dto("server-address"))).toBeNull();
		expect(addonCreditsText(dto("server-address"))).toBeNull();
	});

	test("no credits text when the entry cannot be paid with credits", () => {
		expect(
			addonCreditsText({ ...dto("database-mysql"), payWith: ["plan"] })
		).toBeNull();
	});
});

describe("grouping", () => {
	test("groups in category order, keeps catalog order inside a group, drops empty groups", () => {
		const groups = groupAddonsByCategory(
			ADDON_CATALOG.map((entry) => addonCatalogEntryDto(entry, true))
		);
		expect(groups.map((group) => group.category)).toEqual([
			"Data",
			"Community",
			"Network",
			"Storage",
			"Backups",
			"Support",
		]);
		expect(groups[0]?.entries.map((entry) => entry.id)).toEqual([
			"database-mysql",
			"database-postgres",
			"database-redis",
		]);
		expect(groupAddonsByCategory([dto("static-ip")])).toEqual([
			{ category: "Network", entries: [dto("static-ip")] },
		]);
	});

	test("puts a category from a newer API last instead of dropping it", () => {
		const newer = { ...dto("static-ip"), category: "Gadgets", id: "x" };
		const groups = groupAddonsByCategory([newer, dto("website")]);
		expect(groups.map((group) => group.category)).toEqual([
			"Community",
			"Gadgets",
		]);
	});
});

describe("catalog source", () => {
	test("uses the API's catalog when it sends one", () => {
		const sent = [dto("static-ip"), dto("server-address")];
		expect(addonCatalogEntries({ addonCatalog: sent })).toEqual(sent);
	});

	test("older APIs: the built-in catalog, offered from the older add-on list and features", () => {
		const entries = addonCatalogEntries({
			addons: [
				{
					description: "",
					id: "static-ip",
					name: "",
					notOfferedOn: [],
					offered: true,
					permission: "billing",
					priceHourlyCents: 0.7,
					priceMonthlyCents: 499,
				},
			],
			features: { offsiteBackups: false, vanityDomains: true },
		});
		const offered = (id: string) =>
			entries.find((entry) => entry.id === id)?.offered;
		expect(entries).toHaveLength(RELEASED_ADDON_CATALOG.length);
		expect(entries.some((entry) => entry.id === "website")).toBe(false);
		expect(offered("static-ip")).toBe(true);
		expect(offered("extra-storage")).toBe(false);
		expect(offered("custom-domain")).toBe(true);
		expect(offered("offsite-backup-copies")).toBe(false);
	});
});

describe("button", () => {
	test("opens the add-on's server page, or an account page", () => {
		expect(addonHref(dto("static-ip"), "/servers/s1")).toBe(
			"/servers/s1/settings#static-ip"
		);
		expect(addonHref(dto("priority-support"), "/servers/s1")).toBe("/account");
		expect(addonHref({ page: null }, "/servers/s1")).toBeNull();
	});

	test("offers no button for what cannot be opened", () => {
		expect(addonActionLabel("off")).toBe("Add");
		expect(addonActionLabel("on")).toBe("Manage");
		expect(addonActionLabel("included")).toBe("Manage");
		expect(addonActionLabel("plan-type")).toBeNull();
		expect(addonActionLabel("unavailable")).toBeNull();
	});
});
