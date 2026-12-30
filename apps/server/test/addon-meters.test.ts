import { describe, expect, test } from "bun:test";
import {
	UsageRecord,
	type UsageRecordFields,
} from "@alchemy/db/models/usage-record.model";
import { SERVER_ADDON_METERS } from "@alchemy/shared/addon-meters";
import { ADDON_PRICES, addonHourlyCents } from "@alchemy/shared/addon-prices";

import { ADDON_METERS } from "../src/addons/meters";
import {
	billedAddonIds,
	billedAddonUnits,
	METERED_ADDONS,
} from "../src/billing/metered-addons";
import { usageEvents } from "../src/billing/usage";
import { recordCents } from "../src/billing/usage-minimum";

/**
 * Add-ons paid with the plan under usage billing: a line on the server's
 * own Polar invoice, billed per unit and minute like extra storage.
 */

const MYSQL_HOURLY = addonHourlyCents(ADDON_PRICES["database-mysql"]);

describe("server add-on meters", () => {
	test("follow the handler add-ons, one per add-on paid with the plan", () => {
		expect(ADDON_METERS.map((meter) => meter.id)).toEqual([
			"static-ip",
			"extra-storage",
			...SERVER_ADDON_METERS.map((meter) => meter.id),
			"extra-memory",
		]);
		const mysql = METERED_ADDONS.find((addon) => addon.id === "database-mysql");
		expect(mysql).toMatchObject({
			inflightField: "inflightMinutesDatabaseMysql",
			minutesField: "minutesDatabaseMysql",
			reportedField: "reportedMinutesDatabaseMysql",
			state: "database_mysql",
		});
	});

	test("the usage record declares every field the meters write", () => {
		for (const addon of METERED_ADDONS) {
			for (const field of [
				addon.minutesField,
				addon.reportedField,
				addon.inflightField,
			]) {
				expect(`${field}: ${Boolean(UsageRecord.schema.path(field))}`).toBe(
					`${field}: true`
				);
			}
		}
	});

	test("bill every unit on the server record, and nothing without units", () => {
		const server = { addonUnits: { "database-mysql": 2, website: 0 } } as never;
		const billed = billedAddonIds(server);
		expect(billed).toEqual(["database-mysql"]);
		expect(billedAddonUnits(server, billed)).toEqual({ "database-mysql": 2 });
		const hydrated = {
			addonUnits: new Map([["database-redis", 3]]),
		} as never;
		expect(billedAddonUnits(hydrated, billedAddonIds(hydrated))).toEqual({
			"database-redis": 3,
		});
		expect(billedAddonIds({})).toEqual([]);
	});

	test("bill extra memory per GB only while a VM runs", () => {
		const running = {
			planAddons: { extraMemoryGb: 2, extraServers: 0 },
			status: "active",
		} as never;
		const billed = billedAddonIds(running);
		expect(billed).toEqual(["extra-memory"]);
		expect(billedAddonUnits(running, billed)).toEqual({ "extra-memory": 2 });
		for (const status of ["hibernated", "suspended", "queued"]) {
			expect(
				billedAddonIds({
					planAddons: { extraMemoryGb: 2, extraServers: 0 },
					status,
				} as never)
			).toEqual([]);
		}
		expect(
			billedAddonIds({
				planAddons: { extraMemoryGb: 2, extraServers: 0 },
				status: "waking",
				wakeCapacity: { since: new Date() },
			} as never)
		).toEqual([]);
		// A replacement machine has the plan's memory only (#234).
		expect(
			billedAddonIds({
				planAddons: { extraMemoryGb: 2, extraServers: 0 },
				serverTypeOverride: "cpx32",
				status: "active",
			} as never)
		).toEqual([]);
		const memory = ADDON_METERS.find((meter) => meter.id === "extra-memory");
		expect(memory?.priceHourlyCents).toBe(549 / 730);
		expect(memory?.priceMonthlyCents).toBe(549);
	});

	test("send the unit-minutes as their own event on the server's invoice", () => {
		const now = new Date("2027-03-01T10:20:00Z");
		const record = {
			_id: "r1",
			attempts: 0,
			inflightMinutesHibernated: null,
			inflightMinutesRunning: null,
			minutesDatabaseMysql: 40,
			minutesHibernated: 0,
			minutesRunning: 20,
			periodStart: new Date("2027-03-01T10:00:00Z"),
			planId: "spark",
			planScopedIds: true,
			reportedMinutesDatabaseMysql: 0,
			reportedMinutesHibernated: 0,
			reportedMinutesRunning: 0,
			serverId: { toString: () => "s1" },
			userId: "u1",
		} as unknown as Parameters<typeof usageEvents>[0];
		const events = usageEvents(record, now);
		expect(events.map((event) => event.metadata.state)).toEqual([
			"running",
			"database_mysql",
		]);
		expect(events[1]).toMatchObject({
			externalCustomerId: "u1",
			externalId: "s1:2027-03-01T10:00:00.000Z:spark:database_mysql:40",
			metadata: { minutes: 40, serverId: "s1" },
		});
	});

	test("count toward the monthly minimum at the hourly price per unit", () => {
		const record = {
			minutesDatabaseMysql: 120,
			minutesHibernated: 0,
			minutesRunning: 0,
			planId: null,
			userId: "u1",
		} as Pick<UsageRecordFields, "minutesHibernated" | "minutesRunning"> &
			Record<string, unknown>;
		// Two databases for one hour.
		expect(recordCents(record as never)).toBeCloseTo(2 * MYSQL_HOURLY, 10);
	});
});
