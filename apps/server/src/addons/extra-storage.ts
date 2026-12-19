import { GameServer } from "@alchemy/db/models/game-server.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { EXTRA_STORAGE_ADDON, getAddon } from "@alchemy/shared/addons";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	extraStorageHourlyCents,
	extraStorageMonthlyCents,
} from "@alchemy/shared/extra-storage";
import { planPricesIn } from "@alchemy/shared/location-prices";
import type { LocationId } from "@alchemy/shared/locations";
import { getPlan, type Plan, volumeFloorGb } from "@alchemy/shared/plans";
import { conflict } from "../lib/errors";
import type { AddonConfig, AddonHandler, AddonServerRecord } from "./types";

const entry = getAddon(EXTRA_STORAGE_ADDON.id);
if (!entry) {
	throw new Error("The add-on catalog has no extra-storage entry");
}

/**
 * Server record field with the GB of extra storage billed (absent or 0:
 * off). Written only by a plan change (`services/plan-change.ts`).
 */
export const EXTRA_STORAGE_FIELD = "extraStorageGb";

/** Usage record fields of its GB-minutes (`minutes<recordKey>` and friends). */
const RECORD_KEY = "ExtraStorage";
const USAGE_RECORD_FIELDS = [
	`minutes${RECORD_KEY}`,
	`reportedMinutes${RECORD_KEY}`,
	`inflightMinutes${RECORD_KEY}`,
] as const;

/**
 * Whether the records can hold extra storage: the server model declares
 * {@link EXTRA_STORAGE_FIELD} and, with usage billing, the usage record
 * model declares its three fields. Mongoose drops undeclared paths, so
 * without them the GB would never be stored or billed; extra storage then
 * stays unavailable and a downgrade is refused as before.
 */
export function extraStorageModelReady(billingMode: BillingMode): boolean {
	if (!GameServer.schema.path(EXTRA_STORAGE_FIELD)) {
		return false;
	}
	if (billingMode !== "usage") {
		return true;
	}
	return USAGE_RECORD_FIELDS.every((field) =>
		Boolean(UsageRecord.schema.path(field))
	);
}

/** GB of extra storage billed for a server (0: off). */
export function serverExtraStorageGb(server: AddonServerRecord): number {
	const value = (server as Record<string, unknown>)[EXTRA_STORAGE_FIELD];
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? Math.ceil(value)
		: 0;
}

/**
 * Whether a plan with its extra storage costs more than another where the
 * server runs: by the month or, when usage is billed, by the running hour.
 */
export function planCostsMore(
	location: LocationId,
	mode: BillingMode,
	from: { extraGb: number; plan: Plan },
	to: { extraGb: number; plan: Plan }
): boolean {
	const before = planPricesIn(from.plan, location);
	const after = planPricesIn(to.plan, location);
	const monthly =
		after.priceMonthlyCents + extraStorageMonthlyCents(to.extraGb) >
		before.priceMonthlyCents + extraStorageMonthlyCents(from.extraGb);
	const hourly =
		after.priceHourlyCents + extraStorageHourlyCents(to.extraGb) >
		before.priceHourlyCents + extraStorageHourlyCents(from.extraGb);
	return monthly || (mode === "usage" && hourly);
}

/**
 * The server's data disk (Volume) in GB as a plan change counts it: the
 * stored size, else the size the provisioner floors it at (see
 * `volumeFloorGb`). Null when the plan is unknown.
 */
export function serverDataDiskGb(
	server: Pick<AddonServerRecord, "hetzner" | "location" | "planId">
): number | null {
	const plan = server.planId ? getPlan(server.planId) : undefined;
	if (!plan) {
		return null;
	}
	return volumeFloorGb({
		location: server.location,
		planId: plan.id,
		storedVolumeGb: server.hetzner?.volumeGb,
		volumeExists: Boolean(server.hetzner?.volumeId),
	});
}

/**
 * Whether the platform sells extra storage: usage billing (metered per GB)
 * or no billing at all. Not with subscription billing yet: it needs a
 * per-GB Polar product and an SDK that can change a subscription's units.
 */
export function extraStorageOffered(
	config: Pick<AddonConfig, "billingMode">,
	ready: boolean = extraStorageModelReady(config.billingMode)
): boolean {
	return config.billingMode !== "subscription" && ready;
}

/**
 * Whether a plan change of this server may keep a larger data disk as
 * extra storage: the platform sells it, the server is not a free trial and
 * is not billed by subscription.
 */
export function extraStorageAllowed(
	server: Pick<AddonServerRecord, "billing" | "trial">,
	billingMode: BillingMode,
	ready: boolean = extraStorageModelReady(billingMode)
): boolean {
	return (
		extraStorageOffered({ billingMode }, ready) &&
		server.trial?.active !== true &&
		server.billing?.mode !== "subscription"
	);
}

/** Refusal of the add-on routes: extra storage follows the plan. */
function notSwitchable() {
	return conflict(
		"Extra storage follows your plan: change the plan to add or remove it",
		"addon_not_switchable"
	);
}

/** Extra storage: a data disk kept larger than the plan includes, billed per GB. */
export const extraStorageHandler: AddonHandler = {
	addon: entry,
	afterSave: () => Promise.resolve(),
	applyToStack: (_deps, server) => Promise.resolve({ apply: "none", server }),
	assertAvailable: () => {
		throw notSwitchable();
	},
	dtoFields: (server) => {
		const dataDiskGb = serverDataDiskGb(server);
		return {
			...(dataDiskGb === null ? {} : { dataDiskGb }),
			quantity: serverExtraStorageGb(server),
		};
	},
	isOn: (server) => serverExtraStorageGb(server) > 0,
	label: "Extra storage",
	meter: {
		// The Volume exists awake and asleep: every minute is billed while on.
		billed: (server) => serverExtraStorageGb(server) > 0,
		recordKey: RECORD_KEY,
		select: { [EXTRA_STORAGE_FIELD]: 1 },
		units: serverExtraStorageGb,
	},
	offered: (config) => extraStorageOffered(config),
	// Only a plan change sets it; the add-on routes and PATCH cannot.
	plan: (_deps, server, enabled) =>
		enabled === undefined
			? Promise.resolve({
					addonId: EXTRA_STORAGE_ADDON.id,
					changes: [],
					disabled: false,
					on: serverExtraStorageGb(server) > 0,
					set: {},
				})
			: Promise.reject(notSwitchable()),
};
