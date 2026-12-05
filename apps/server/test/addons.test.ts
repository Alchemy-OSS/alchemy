import { describe, expect, test } from "bun:test";
import type { UsageRecordFields } from "@alchemy/db/models/usage-record.model";
import { STATIC_IP_ADDON } from "@alchemy/shared/addons";
import { getGame } from "@alchemy/shared/games";
import { OWNER_ACCESS, type ServerAccess } from "@alchemy/shared/permissions";
import { PLANS } from "@alchemy/shared/plans";

import {
	ADDON_HANDLERS,
	addonHandler,
	catalogAddons,
	offeredAddonIds,
	serverAddons,
} from "../src/addons";
import { staticIpAddonOffered, staticIpHandler } from "../src/addons/static-ip";
import {
	billedAddonIds,
	journalAddonFields,
	journaledAddonOn,
	METERED_ADDONS,
} from "../src/billing/metered-addons";
import { usageEvents } from "../src/billing/usage";
import { recordCents } from "../src/billing/usage-minimum";
import { USAGE_EVENT_NAME } from "../src/billing/usage-zones";
import type { AppConfig } from "../src/config";
import { ApiHttpError } from "../src/lib/errors";
import { assertCanSwitchAddon, assertCanUpdate } from "../src/routes/servers";

type Config = Pick<AppConfig, "billingMode" | "polarProducts" | "stableIp">;

const CONFIGS: Config[] = [
	{ billingMode: "disabled", polarProducts: {}, stableIp: true },
	{ billingMode: "usage", polarProducts: {}, stableIp: true },
	{ billingMode: "usage", polarProducts: {}, stableIp: false },
	{ billingMode: "subscription", polarProducts: {}, stableIp: true },
	{
		billingMode: "subscription",
		polarProducts: { "static-ip": "prod_ip" },
		stableIp: true,
	},
	{
		billingMode: "subscription",
		polarProducts: { "static-ip": "prod_ip" },
		stableIp: false,
	},
];

describe("add-on handlers", () => {
	test("one handler per catalog entry, Static IP first", () => {
		expect(ADDON_HANDLERS.map((handler) => handler.addon.id)).toEqual([
			"static-ip",
			"extra-storage",
		]);
		expect(addonHandler("static-ip")).toBe(staticIpHandler);
		expect(addonHandler("fastdl")).toBeUndefined();
	});

	test("the platform offers Static IP only where it lands on the server's own bill", () => {
		for (const config of CONFIGS) {
			expect(offeredAddonIds(config).includes("static-ip")).toBe(
				staticIpAddonOffered(config)
			);
		}
		expect(CONFIGS.map(staticIpAddonOffered)).toEqual([
			true,
			true,
			// No Floating IPs.
			false,
			// Subscription billing: no checkout of its own, even with a product.
			false,
			false,
			false,
		]);
	});

	test("which add-ons are on, pending and available, from the record", () => {
		const offered = ["static-ip"];
		// Static IP's entry (extra storage has its own tests).
		const staticIpOf = (...args: Parameters<typeof serverAddons>) =>
			serverAddons(...args).filter((entry) => entry.id === "static-ip");
		// Pre-v5 server: no stored flag, has its Floating IP.
		expect(staticIpOf({}, offered)).toEqual([
			{ available: true, id: "static-ip", on: true, pending: false },
		]);
		expect(staticIpOf({ staticIp: false }, offered)).toEqual([
			{ available: true, id: "static-ip", on: false, pending: false },
		]);
		// Chosen at create before add-ons moved onto the server's bill: no
		// checkout waits for it any more.
		expect(
			staticIpOf(
				{ billing: { staticIpRequested: true } as never, staticIp: false },
				offered
			)
		).toEqual([
			{ available: true, id: "static-ip", on: false, pending: false },
		]);
		// A subscription-billed server says why it cannot have it.
		const usage = CONFIGS[1] as Config;
		expect(
			staticIpOf(
				{ billing: { mode: "subscription" } as never, staticIp: false },
				offeredAddonIds(usage),
				usage
			)
		).toEqual([
			{
				available: false,
				id: "static-ip",
				on: false,
				pending: false,
				unavailableReason: "plan_type",
			},
		]);
		const subscription = CONFIGS[4] as Config;
		expect(
			staticIpOf(
				{ billing: { mode: "subscription" } as never, staticIp: false },
				offeredAddonIds(subscription),
				subscription
			)
		).toEqual([
			{
				available: false,
				id: "static-ip",
				on: false,
				pending: false,
				unavailableReason: "plan_type",
			},
		]);
		// No reason where billing is not the cause (no Floating IPs).
		const noIp = CONFIGS[5] as Config;
		expect(
			staticIpOf(
				{ billing: { mode: "subscription" } as never, staticIp: false },
				offeredAddonIds(noIp),
				noIp
			)
		).toEqual([
			{ available: false, id: "static-ip", on: false, pending: false },
		]);
		// Trial: never on, never offered.
		expect(
			staticIpOf({ staticIp: true, trial: { active: true } as never }, offered)
		).toEqual([
			{ available: false, id: "static-ip", on: false, pending: false },
		]);
		// Platform does not sell it.
		expect(staticIpOf({ staticIp: true }, [])).toEqual([
			{ available: false, id: "static-ip", on: true, pending: false },
		]);
	});

	test("the public catalog lists the add-on with its prices", () => {
		const [entry] = catalogAddons(CONFIGS[1] as Config);
		expect(entry).toEqual({
			description: expect.any(String),
			id: "static-ip",
			name: STATIC_IP_ADDON.name,
			notOfferedOn: ["trial"],
			offered: true,
			permission: "billing",
			priceHourlyCents: 0.7,
			priceMonthlyCents: 499,
		});
		expect(catalogAddons(CONFIGS[4] as Config)[0]?.offered).toBe(false);
	});
});

describe("add-on permissions (same as PATCH { staticIp })", () => {
	const member = (permissions: string[]): ServerAccess =>
		({ permissions, role: "member" }) as ServerAccess;
	const game = getGame("minecraft-java");

	const errorOf = (fn: () => void): string | null => {
		try {
			fn();
			return null;
		} catch (error) {
			expect(error).toBeInstanceOf(ApiHttpError);
			return `${(error as ApiHttpError).status} ${(error as Error).message}`;
		}
	};

	test("settings and billing, checked in that order", () => {
		if (!game) {
			throw new Error("missing minecraft-java");
		}
		const cases = [
			OWNER_ACCESS,
			member(["settings", "billing"]),
			member(["settings"]),
			member(["billing"]),
			member([]),
		];
		for (const access of cases) {
			const viaPatch = errorOf(() =>
				assertCanUpdate(access, game, { staticIp: true })
			);
			const viaRoute = errorOf(() =>
				assertCanSwitchAddon(access, staticIpHandler)
			);
			expect(viaRoute).toBe(viaPatch);
		}
		expect(
			errorOf(() => assertCanSwitchAddon(OWNER_ACCESS, staticIpHandler))
		).toBeNull();
		expect(
			errorOf(() => assertCanSwitchAddon(member(["settings"]), staticIpHandler))
		).toStartWith("403 ");
	});
});

describe("usage billing of add-ons (pinned: existing Polar meters depend on it)", () => {
	test("meter state, event name and record fields stay byte for byte", () => {
		expect(USAGE_EVENT_NAME).toBe("gameserver.runtime");
		expect(
			METERED_ADDONS.slice(0, 2).map(
				({ id, inflightField, minutesField, reportedField, state }) => ({
					id,
					inflightField,
					minutesField,
					reportedField,
					state,
				})
			)
		).toEqual([
			{
				id: "static-ip",
				inflightField: "inflightMinutesStaticIp",
				minutesField: "minutesStaticIp",
				reportedField: "reportedMinutesStaticIp",
				state: "static_ip",
			},
			{
				id: "extra-storage",
				inflightField: "inflightMinutesExtraStorage",
				minutesField: "minutesExtraStorage",
				reportedField: "reportedMinutesExtraStorage",
				state: "extra_storage",
			},
		]);
		expect(STATIC_IP_ADDON.polarSlug).toBe("static-ip");
	});

	type Rec = Parameters<typeof usageEvents>[0];
	const now = new Date("2026-03-01T10:20:00Z");
	const base = {
		_id: "r1",
		attempts: 0,
		inflightMinutesHibernated: null,
		inflightMinutesRunning: null,
		periodStart: new Date("2026-03-01T10:00:00Z"),
		planId: "spark",
		planScopedIds: true,
		serverId: { toString: () => "s1" },
		userId: "u1",
	};
	const rec = (fields: Partial<UsageRecordFields>): Rec =>
		({ ...base, ...fields }) as unknown as Rec;

	test("events of a bucket with Static IP minutes are unchanged", () => {
		const events = usageEvents(
			rec({
				minutesHibernated: 0,
				minutesRunning: 30,
				minutesStaticIp: 45,
				reportedMinutesHibernated: 0,
				reportedMinutesRunning: 10,
				reportedMinutesStaticIp: 15,
			}),
			now
		);
		// What the pre-catalog meter sent for this record.
		expect(events).toEqual([
			{
				externalCustomerId: "u1",
				externalId: "s1:2026-03-01T10:00:00.000Z:spark:running:30",
				metadata: {
					minutes: 20,
					planId: "spark",
					serverId: "s1",
					state: "running",
				},
				name: "gameserver.runtime",
				timestamp: now,
			},
			{
				externalCustomerId: "u1",
				externalId: "s1:2026-03-01T10:00:00.000Z:spark:static_ip:45",
				metadata: {
					minutes: 30,
					planId: "spark",
					serverId: "s1",
					state: "static_ip",
				},
				name: "gameserver.runtime",
				timestamp: now,
			},
		]);
	});

	test("a frozen segment resends the same Static IP event", () => {
		const events = usageEvents(
			rec({
				inflightMinutesStaticIp: 40,
				minutesHibernated: 0,
				minutesRunning: 0,
				minutesStaticIp: 55,
				reportedMinutesHibernated: 0,
				reportedMinutesRunning: 0,
				reportedMinutesStaticIp: 0,
			}),
			now
		);
		expect(events.map((event) => event.externalId)).toEqual([
			"s1:2026-03-01T10:00:00.000Z:spark:static_ip:40",
		]);
		expect(events[0]?.metadata.minutes).toBe(40);
	});

	test("records written before v5 (no Static IP fields) send no add-on event", () => {
		const events = usageEvents(
			rec({
				minutesHibernated: 5,
				minutesRunning: 0,
				planScopedIds: false,
				reportedMinutesHibernated: 0,
				reportedMinutesRunning: 0,
			}),
			now
		);
		expect(events.map((event) => event.externalId)).toEqual([
			"s1:2026-03-01T10:00:00.000Z:hibernated:5",
		]);
	});

	test("who is billed for Static IP, and the journal flag older builds read", () => {
		expect(billedAddonIds({ staticIp: true, trial: null })).toEqual([
			"static-ip",
		]);
		// Pre-v5 servers keep their Floating IP free; trials never have one.
		expect(billedAddonIds({ trial: null })).toEqual([]);
		expect(billedAddonIds({ staticIp: false })).toEqual([]);
		expect(
			billedAddonIds({ staticIp: true, trial: { active: true } as never })
		).toEqual([]);
		expect(journalAddonFields(["static-ip"])).toEqual({
			addons: ["static-ip"],
			staticIp: true,
		});
		expect(journalAddonFields([])).toEqual({ addons: [], staticIp: false });
		const [staticIp] = METERED_ADDONS;
		if (!staticIp) {
			throw new Error("missing metered add-on");
		}
		// Journals written before the catalog carry only `staticIp`.
		expect(journaledAddonOn({ staticIp: true }, staticIp)).toBe(true);
		expect(journaledAddonOn({ staticIp: false }, staticIp)).toBe(false);
		expect(journaledAddonOn({}, staticIp)).toBe(false);
		expect(journaledAddonOn(journalAddonFields(["static-ip"]), staticIp)).toBe(
			true
		);
	});

	test("monthly minimum prices Static IP minutes as before", () => {
		const record = {
			minutesHibernated: 60,
			minutesRunning: 60,
			minutesStaticIp: 60,
			planId: "spark",
			userId: "u",
		};
		// The pre-catalog formula, exactly.
		const before =
			(60 * PLANS.spark.priceHourlyCents) / 60 +
			(60 * PLANS.spark.priceHibernatedHourlyCents) / 60 +
			(60 * 0.7) / 60;
		expect(recordCents(record)).toBe(before);
		expect(
			recordCents({ ...record, minutesStaticIp: undefined, planId: null })
		).toBe(0);
		expect(recordCents({ ...record, planId: null })).toBe((60 * 0.7) / 60);
	});
});
