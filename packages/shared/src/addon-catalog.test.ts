import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import {
	ADDON_CATALOG,
	AddonCatalogEntryDtoSchema,
	addonCatalogEntryDto,
	CATALOG_ADDON_IDS,
	getCatalogEntry,
} from "./addon-catalog";
import { ADDON_PRICES, addonHourlyCents, addonPrice } from "./addon-prices";
import { ADDONS } from "./addons";
import { HOURS_PER_MONTH } from "./economics";

/** The fixed table of the add-ons wave: id, name in the panel, scope. */
const FIXED_TABLE = [
	["static-ip", "Static IP + wake-on-connect", "server"],
	["extra-storage", "Extra storage", "server"],
	["database-mysql", "MySQL database", "server"],
	["database-postgres", "PostgreSQL database", "server"],
	["database-redis", "Redis", "server"],
	["website", "Community website", "server"],
	["backup-storage", "Extra backup storage", "server"],
	["discord-bot", "Discord bot", "server"],
	["voice-mumble", "Voice server (Mumble)", "server"],
	["priority-support", "Priority support", "account"],
] as const;

/** Copy that would offer something at no cost or a trial. */
const BANNED_WORDS = /\b(free|trial|starter credits?)\b/i;
/** A key of the price table (one tab deep) and a number on a line. */
const PRICE_ROW_KEY = /^\t"?([a-z-]+)"?: \{$/;
const NUMBER_VALUE = /:\s*[\d.]+,/;
const LINE_BREAK = /\r?\n/;

const sold = ADDON_CATALOG.filter((entry) => !entry.included);
const included = ADDON_CATALOG.filter((entry) => entry.included);

describe("add-on catalog contract", () => {
	it("has unique ids", () => {
		const ids = ADDON_CATALOG.map((entry) => entry.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("sells exactly the fixed ids, in the owner's order, with their panel names and scope", () => {
		expect(sold.map((entry) => [entry.id, entry.name, entry.scope])).toEqual(
			FIXED_TABLE.map((row) => [...row])
		);
		expect([...CATALOG_ADDON_IDS]).toEqual(FIXED_TABLE.map(([id]) => id));
	});

	it("gives every sold entry a price row and no included entry a price", () => {
		for (const entry of sold) {
			expect(addonPrice(entry.id)).toBeDefined();
			expect(entry.payWith).toEqual(["plan", "credits"]);
		}
		for (const entry of included) {
			expect(addonPrice(entry.id)).toBeUndefined();
			expect(entry.payWith).toEqual([]);
			const dto = addonCatalogEntryDto(entry, true);
			expect(dto.priceMonthlyCents).toBeUndefined();
			expect(dto.creditsMonthly).toBeUndefined();
		}
		// No price row without a sold entry (a typo would price nothing).
		for (const id of Object.keys(ADDON_PRICES)) {
			expect(getCatalogEntry(id)?.included).toBe(false);
		}
	});

	it("never offers a sold add-on on a trial server", () => {
		for (const entry of sold) {
			expect(entry.notOfferedOn).toContain("trial");
		}
	});

	it("has no copy that offers something at no cost or a trial", () => {
		for (const entry of ADDON_CATALOG) {
			expect(entry.name).not.toMatch(BANNED_WORDS);
			expect(entry.description).not.toMatch(BANNED_WORDS);
			expect(entry.description.endsWith(".")).toBe(true);
		}
	});

	it("starts every new add-on as planned and keeps the two existing ones available", () => {
		const available = sold
			.filter((entry) => entry.status === "available")
			.map((entry) => entry.id);
		expect(available).toEqual(["static-ip", "extra-storage"]);
		// The switched add-ons of `./addons` are available catalog entries.
		for (const addon of ADDONS) {
			expect(getCatalogEntry(addon.id)?.status).toBe("available");
		}
	});
});

describe("add-on prices", () => {
	it("is the one source of the prices the switched add-ons bill", () => {
		for (const addon of ADDONS) {
			const price = addonPrice(addon.id);
			expect(price).toBeDefined();
			if (!price) {
				continue;
			}
			expect(addon.priceMonthlyCents).toBe(price.monthlyCents);
			expect(addon.priceHourlyCents).toBe(addonHourlyCents(price));
		}
	});

	it("derives hourly prices from monthly over the same hours as economics", () => {
		expect(addonHourlyCents({ monthlyCents: 730 })).toBe(730 / HOURS_PER_MONTH);
		// An own hourly price wins (Static IP).
		expect(addonHourlyCents({ hourlyCents: 0.7, monthlyCents: 499 })).toBe(0.7);
	});

	it("has no placeholder left and states a cost basis on every number", () => {
		const source = readFileSync(
			new URL("./addon-prices.ts", import.meta.url),
			"utf8"
		);
		const databases = readFileSync(
			new URL("./databases.ts", import.meta.url),
			"utf8"
		);
		expect(source).not.toContain("PLACEHOLDER");
		expect(databases).not.toContain("PLACEHOLDER");
		const start = source.indexOf("export const ADDON_PRICES");
		const end = source.indexOf("} as const satisfies", start);
		// Split on CRLF too: a Windows checkout may convert line endings.
		const table = source.slice(start, end).split(LINE_BREAK);
		let current = "";
		const unexplained: string[] = [];
		for (const line of table) {
			const [, key] = line.match(PRICE_ROW_KEY) ?? [];
			if (key) {
				current = key;
				continue;
			}
			const number = NUMBER_VALUE.test(line);
			// The two existing prices explain themselves on the line above.
			const existing = current === "static-ip" || current === "extra-storage";
			if (number && !existing && !line.includes("// ")) {
				unexplained.push(`${current}: ${line.trim()}`);
			}
		}
		expect(unexplained).toEqual([]);
		const grace = source
			.split(LINE_BREAK)
			.find((line) => line.startsWith("export const ADDON_CREDITS_GRACE_DAYS"));
		expect(grace).toContain("// ");
	});
});

describe("catalog answer entries", () => {
	it("never reports a planned add-on as offered", () => {
		const planned = getCatalogEntry("database-mysql");
		if (!planned) {
			throw new Error("missing database-mysql");
		}
		expect(addonCatalogEntryDto(planned, true).offered).toBe(false);
		const staticIp = getCatalogEntry("static-ip");
		if (!staticIp) {
			throw new Error("missing static-ip");
		}
		expect(addonCatalogEntryDto(staticIp, true).offered).toBe(true);
		expect(addonCatalogEntryDto(staticIp, false).offered).toBe(false);
	});

	it("sends price, unit and limits from the price file; no credits while credits are hidden", () => {
		const entry = getCatalogEntry("database-redis");
		if (!entry) {
			throw new Error("missing database-redis");
		}
		const dto = addonCatalogEntryDto(entry, true);
		const price = ADDON_PRICES["database-redis"];
		expect(dto).toMatchObject({
			limits: price.limits,
			priceMonthlyCents: price.monthlyCents,
			unit: price.unit,
		});
		expect(dto.creditsMonthly).toBeUndefined();
		expect(dto.payWith).toEqual(["plan"]);
		expect(AddonCatalogEntryDtoSchema.safeParse(dto).success).toBe(true);
	});

	it("parses a newer catalog with categories and kinds this client does not know", () => {
		const entry = getCatalogEntry("static-ip");
		if (!entry) {
			throw new Error("missing static-ip");
		}
		const newer = {
			...addonCatalogEntryDto(entry, true),
			category: "Something new",
			id: "a-later-addon",
			kind: "bundle",
			status: "beta",
		};
		expect(AddonCatalogEntryDtoSchema.safeParse(newer).success).toBe(true);
	});
});
