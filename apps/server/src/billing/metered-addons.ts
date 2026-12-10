import type { PendingUsageMeter } from "@alchemy/db/models/game-server-billing";
import type { UsageMeterState } from "@alchemy/shared/plans";

import { ADDON_METERS, type AddonMeter } from "../addons/meters";
import type { AddonServerRecord } from "../addons/types";

/**
 * The add-ons the usage meter bills next to `running` / `hibernated`: which
 * are billed for a server's minute, with how many units, and how an advance
 * journals them (`billing.pendingMeter`). Used by `./usage`,
 * `./usage-apply` and `./usage-cap`.
 */

/**
 * Add-ons metered in parallel with `running` / `hibernated` (`ADDON_METERS`:
 * v5 B2 Static IP, state `static_ip`, record fields `minutesStaticIp` /
 * `reportedMinutesStaticIp` / `inflightMinutesStaticIp`; then extra storage
 * and every add-on paid with the plan, per unit).
 */
export interface MeteredAddon {
	id: string;
	/** `inflightMinutes<key>`: frozen total of the segment being ingested. */
	inflightField: string;
	/** Its billing rule (who is billed, units, projection). */
	meter: AddonMeter;
	/** `minutes<key>`: minutes metered in the bucket. */
	minutesField: string;
	/** `reportedMinutes<key>`: minutes Polar acknowledged. */
	reportedField: string;
	/** `metadata.state` of its `gameserver.runtime` events. */
	state: UsageMeterState;
}

export const METERED_ADDONS: readonly MeteredAddon[] = ADDON_METERS.map(
	(meter) => ({
		id: meter.id,
		inflightField: `inflightMinutes${meter.recordKey}`,
		meter,
		minutesField: `minutes${meter.recordKey}`,
		reportedField: `reportedMinutes${meter.recordKey}`,
		state: meter.state,
	})
);

/** `{ <field of each add-on>: value(addon) }`, for bucket updates. */
export function addonFields(
	field: "inflightField" | "minutesField" | "reportedField",
	value: (addon: MeteredAddon) => unknown
): Record<string, unknown> {
	return Object.fromEntries(
		METERED_ADDONS.map((addon) => [addon[field], value(addon)])
	);
}

/** Add-on ids billed for a server's minute (each handler's own rule). */
export function billedAddonIds(server: AddonServerRecord): string[] {
	return METERED_ADDONS.filter((addon) => addon.meter.billed(server)).map(
		(addon) => addon.id
	);
}

/**
 * A journaled advance. `addonUnits` is new (add-ons sold by quantity,
 * extra storage: GB per minute); `billing.pendingMeter` is a Mixed field,
 * so it is stored as it is. Absent on older journals: 1 unit.
 */
export type JournaledMeter = PendingUsageMeter & {
	addonUnits?: Record<string, number>;
};

/** Units per minute of the billed add-ons sold by quantity (extra storage: GB). */
export function billedAddonUnits(
	server: AddonServerRecord,
	billed: readonly string[]
): Record<string, number> {
	const units: Record<string, number> = {};
	for (const addon of METERED_ADDONS) {
		const unitsOf = addon.meter.units;
		if (unitsOf && billed.includes(addon.id)) {
			units[addon.id] = unitsOf(server);
		}
	}
	return units;
}

/** Units per minute a journaled advance bills for an add-on (1 when not sold by quantity). */
export function journaledAddonUnits(
	pending: Pick<JournaledMeter, "addonUnits">,
	addon: Pick<MeteredAddon, "id">
): number {
	const units = pending.addonUnits?.[addon.id];
	return typeof units === "number" && Number.isFinite(units) && units >= 0
		? units
		: 1;
}

/**
 * Journal fields of the billed add-ons: `addons`, plus the flag older
 * builds read (`staticIp`), so a rollback replays the same minutes, plus
 * `addonUnits` when an add-on is sold by quantity.
 */
export function journalAddonFields(
	billed: readonly string[],
	units: Record<string, number> = {}
): Pick<JournaledMeter, "addonUnits" | "addons" | "staticIp"> {
	const fields: Pick<JournaledMeter, "addonUnits" | "addons" | "staticIp"> = {
		addons: [...billed],
		...(Object.keys(units).length > 0 ? { addonUnits: { ...units } } : {}),
	};
	for (const addon of METERED_ADDONS) {
		const key = addon.meter.legacyJournalKey;
		if (key) {
			fields[key] = billed.includes(addon.id);
		}
	}
	return fields;
}

/** Whether a journaled advance bills an add-on (`addons`, else the legacy flag). */
export function journaledAddonOn(
	pending: Pick<PendingUsageMeter, "addons" | "staticIp">,
	addon: MeteredAddon
): boolean {
	if (Array.isArray(pending.addons)) {
		return pending.addons.includes(addon.id);
	}
	const key = addon.meter.legacyJournalKey;
	return key ? Boolean(pending[key]) : false;
}
