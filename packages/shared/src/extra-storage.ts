import { EXTRA_STORAGE_ADDON } from "./addons";
import type { PlanChangeCheck } from "./plan-change";
import { formatCents, type Plan } from "./plans";

/**
 * Extra storage (`EXTRA_STORAGE_ADDON` in `./addons`): a server whose data
 * disk (Hetzner Volume) is larger than a plan includes may still move to
 * that plan. The Volume is kept as it is (Volumes only grow) and the GB
 * above the plan's included disk (`Plan.volumeGb`) are billed per GB a
 * month. Moving back to a plan whose included disk covers the data turns
 * it off again. Pure functions shared by the API and the panel.
 */

/** Billing mode of a server, as `GameServerDto.billing.mode` names it. */
export type ExtraStorageBillingMode = "subscription" | "usage" | "free";

/**
 * Whole GB of a data disk above what `target` includes: 0 when the disk
 * fits, rounded up to the next whole GB otherwise.
 */
export function extraStorageGb(
	dataDiskGb: number,
	target: Pick<Plan, "volumeGb">
): number {
	if (!(dataDiskGb > target.volumeGb)) {
		return 0;
	}
	return Math.ceil(dataDiskGb - target.volumeGb);
}

/** Monthly price of `gb` of extra storage, in USD cents (from the catalog). */
export function extraStorageMonthlyCents(gb: number): number {
	return Math.max(0, gb) * EXTRA_STORAGE_ADDON.priceMonthlyCents;
}

/** Hourly usage price of `gb` of extra storage, in USD cents (from the catalog). */
export function extraStorageHourlyCents(gb: number): number {
	return Math.max(0, gb) * EXTRA_STORAGE_ADDON.priceHourlyCents;
}

export interface ExtraStoragePlanCheck {
	check: PlanChangeCheck;
	/** GB of extra storage the server has after the change (0: none). */
	extraStorageGb: number;
}

/**
 * A plan change check with extra storage: `check` is `validatePlanChange`
 * run with the server's real data disk as `currentVolumeGb`. When it only
 * fails because the target's included disk is smaller (`volume_shrink`)
 * and extra storage is `allowed`, the change is fine: the larger disk is
 * kept (`keepsLargerVolume`) and the GB above the target are extra
 * storage. Any other refusal stays as it is. The free move off a retired
 * plan to its successor keeps its larger disk without extra storage, as
 * before.
 */
export function planChangeWithExtraStorage(input: {
	allowed: boolean;
	check: PlanChangeCheck;
	current: Pick<Plan, "hetznerServerType">;
	dataDiskGb: number;
	target: Pick<Plan, "hetznerServerType" | "volumeGb">;
}): ExtraStoragePlanCheck {
	const { check, current, dataDiskGb, target } = input;
	if (check.ok) {
		return {
			check,
			extraStorageGb: check.keepsLargerVolume
				? 0
				: extraStorageGb(dataDiskGb, target),
		};
	}
	if (!(input.allowed && check.code === "volume_shrink")) {
		return { check, extraStorageGb: 0 };
	}
	return {
		check: {
			keepsLargerVolume: true,
			ok: true,
			serverTypeChanges: target.hetznerServerType !== current.hetznerServerType,
			volumeGrows: false,
		},
		extraStorageGb: extraStorageGb(dataDiskGb, target),
	};
}

/**
 * Plain words for a plan change preview, or null when extra storage does
 * not change. "Your data disk is 62 GB. Small includes 15 GB, so 47 GB of
 * extra storage is added for $4.70 a month."
 */
export function extraStorageSentence(input: {
	/** GB of extra storage the server has now (0: none). */
	currentExtraGb: number;
	dataDiskGb: number;
	/** GB of extra storage after the change. */
	extraGb: number;
	mode: ExtraStorageBillingMode;
	target: Pick<Plan, "name" | "volumeGb">;
}): string | null {
	const { currentExtraGb, dataDiskGb, extraGb, mode, target } = input;
	if (extraGb === currentExtraGb) {
		return null;
	}
	const disk = `Your data disk is ${dataDiskGb} GB.`;
	const includes = `${target.name} includes ${target.volumeGb} GB`;
	if (extraGb === 0) {
		return `${disk} ${includes}, so extra storage is no longer needed and is removed.`;
	}
	const price = formatCents(extraStorageMonthlyCents(extraGb));
	const hourly =
		mode === "usage" ? " It is billed by the hour, awake or asleep." : "";
	if (mode === "free") {
		return `${disk} ${includes}, so the server keeps ${extraGb} GB of extra storage.`;
	}
	if (currentExtraGb > 0) {
		return `${disk} ${includes}, so extra storage changes from ${currentExtraGb} GB to ${extraGb} GB, for ${price} a month.${hourly}`;
	}
	return `${disk} ${includes}, so ${extraGb} GB of extra storage is added for ${price} a month.${hourly}`;
}
