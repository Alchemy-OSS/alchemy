import {
	PLAN_ADDON_METERS,
	SERVER_ADDON_METERS,
} from "@alchemy/shared/addon-meters";
import { addonPrice, EXTRA_MEMORY_PRICE } from "@alchemy/shared/addon-prices";
import { addonMeterHourlyCents } from "@alchemy/shared/addons";
import type { ServerStatus } from "@alchemy/shared/api";
import type { UsageMeterState } from "@alchemy/shared/plans";

import { ADDON_HANDLERS } from "./index";
import { ADDON_UNITS_FIELD, resourceAddonUnits } from "./plan-billing";
import type { AddonHandler, AddonServerRecord } from "./types";

/**
 * Every server add-on the usage meter bills in parallel with `running` /
 * `hibernated`, so each one is a line on the same Polar invoice as the
 * server: the switch handler add-ons (Static IP, extra storage) by their
 * own rule, then every add-on paid with the plan that has no handler
 * (`@alchemy/shared/addon-meters`), billed per unit from the server
 * record's `addonUnits`.
 */
export interface AddonMeter {
	/** Whether the minute is billed for this server. */
	billed: (server: AddonServerRecord) => boolean;
	/** Catalog id. */
	id: string;
	/** Journal flag older builds wrote and read (see `AddonHandler.meter`). */
	legacyJournalKey?: "staticIp";
	/** Usage price per unit and hour in cents (monthly minimum). */
	priceHourlyCents: number;
	/** Price per unit and month in cents (the add-on's monthly usage cap). */
	priceMonthlyCents: number;
	/** Usage record fields `minutes<key>`, `reportedMinutes<key>`, `inflightMinutes<key>`. */
	recordKey: string;
	/** Server fields `billed` and `units` read (meter projection). */
	select: Record<string, 1>;
	/** `metadata.state` of its `gameserver.runtime` events. */
	state: UsageMeterState;
	/** Units billed per minute (absent: 1). */
	units?: (server: AddonServerRecord) => number;
}

function handlerMeter(handler: AddonHandler): AddonMeter {
	const { billed, legacyJournalKey, recordKey, select, units } = handler.meter;
	return {
		billed,
		id: handler.addon.id,
		// Read at use: the add-on price follows the live price book (price watch).
		get priceHourlyCents() {
			return handler.addon.priceHourlyCents;
		},
		get priceMonthlyCents() {
			return handler.addon.priceMonthlyCents;
		},
		recordKey,
		select,
		state: handler.addon.meterState as UsageMeterState,
		...(legacyJournalKey ? { legacyJournalKey } : {}),
		...(units ? { units } : {}),
	};
}

function resourceMeter(
	meter: (typeof SERVER_ADDON_METERS)[number]
): AddonMeter {
	return {
		billed: (server) => resourceAddonUnits(server, meter.id) > 0,
		id: meter.id,
		priceHourlyCents: addonMeterHourlyCents(meter.meterState),
		priceMonthlyCents: addonPrice(meter.id)?.monthlyCents ?? 0,
		recordKey: meter.recordKey,
		select: { [ADDON_UNITS_FIELD]: 1 },
		state: meter.meterState,
		units: (server) => resourceAddonUnits(server, meter.id),
	};
}

/**
 * Statuses in which the server's VM exists (the usage meter's "running"
 * rate): extra memory is only billed while it is in use.
 */
const VM_STATUSES: ReadonlySet<string> = new Set<ServerStatus>([
	"provisioning",
	"installing",
	"active",
	"waking",
	"unreachable",
	"hibernating",
]);

/** GB of extra memory on a server record (0: none). */
export function serverExtraMemoryGb(server: AddonServerRecord): number {
	const value = server.planAddons?.extraMemoryGb;
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.floor(value)
		: 0;
}

/**
 * Extra memory (a plan add-on): GB-minutes while a VM runs, at US$5.49 /
 * 730 per GB hour. Asleep there is no VM and nothing to bill; a wake
 * waiting for capacity has no VM either, and one on a replacement type has
 * the plan's memory only (#234).
 */
function extraMemoryMeter(
	meter: (typeof PLAN_ADDON_METERS)[number]
): AddonMeter {
	return {
		billed: (server) =>
			serverExtraMemoryGb(server) > 0 &&
			!(server.wakeCapacity || server.serverTypeOverride) &&
			VM_STATUSES.has(server.status ?? ""),
		id: meter.id,
		priceHourlyCents: addonMeterHourlyCents(meter.meterState),
		priceMonthlyCents: EXTRA_MEMORY_PRICE.monthlyCents,
		recordKey: meter.recordKey,
		select: {
			"planAddons.extraMemoryGb": 1,
			serverTypeOverride: 1,
			status: 1,
			wakeCapacity: 1,
		},
		state: meter.meterState,
		units: serverExtraMemoryGb,
	};
}

/**
 * Handler add-ons first (their order is pinned by existing records), then
 * the catalog add-ons, then the plan add-ons.
 */
export const ADDON_METERS: readonly AddonMeter[] = [
	...ADDON_HANDLERS.map(handlerMeter),
	...SERVER_ADDON_METERS.map(resourceMeter),
	...PLAN_ADDON_METERS.map(extraMemoryMeter),
];
