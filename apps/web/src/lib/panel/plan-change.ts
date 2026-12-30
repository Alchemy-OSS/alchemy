import { EXTRA_STORAGE_ADDON } from "@alchemy/shared/addons";
import type { GameServerDto } from "@alchemy/shared/api";
import {
	extraStorageMonthlyCents,
	extraStorageSentence,
	planChangeWithExtraStorage,
} from "@alchemy/shared/extra-storage";
import type { GameDefinition } from "@alchemy/shared/games";
import { planInLocation } from "@alchemy/shared/location-prices";
import {
	type PlanChangeCheck,
	validatePlanChange,
} from "@alchemy/shared/plan-change";
import {
	formatCents,
	type LocationId,
	type Plan,
	planBillableIn,
} from "@alchemy/shared/plans";

import {
	isPlanPaused,
	NO_SALE_PAUSES,
	type SalePauses,
} from "@alchemy/shared/sale-pauses";

import { ApiRequestError } from "@/lib/api-request";
import { formatMemory, formatRate } from "@/lib/format";

/** Plan change helpers for the Settings → Plan card (F6). */

export interface PlanOption {
	check: PlanChangeCheck;
	/** GB of extra storage the server has after moving to `plan` (0: none). */
	extraStorageGb: number;
	/** The price watch paused new sales of this plan in the server's zone. */
	paused?: boolean;
	plan: Plan;
}

/**
 * Extra storage of a server, from the `extra-storage` entry of
 * `GameServerDto.addons`. Null when the API does not send it (older APIs):
 * smaller-disk plans then stay disabled as before.
 */
export interface ServerExtraStorage {
	/**
	 * A smaller plan may keep the data disk as extra storage: the platform
	 * sells it, and the server is neither a free trial nor billed by
	 * subscription (the API refuses those).
	 */
	allowed: boolean;
	/** GB of extra storage billed now (0: none). */
	currentExtraGb: number;
	/** The server's data disk in GB, as the API counts it for a plan change. */
	dataDiskGb: number;
}

export function serverExtraStorage(
	server: Pick<GameServerDto, "addons" | "billing" | "trial">
): ServerExtraStorage | null {
	const entry = server.addons?.find(
		(addon) => addon.id === EXTRA_STORAGE_ADDON.id
	);
	if (entry?.dataDiskGb === undefined) {
		return null;
	}
	return {
		allowed:
			entry.available &&
			!server.trial &&
			server.billing.mode !== "subscription",
		currentExtraGb: entry.quantity ?? 0,
		dataDiskGb: entry.dataDiskGb,
	};
}

/**
 * Every plan with its validation result against the current one. With the
 * server's extra storage, the check counts the real data disk, and a plan
 * with a smaller included disk is selectable when extra storage is allowed
 * (it keeps the disk and adds `extraStorageGb`).
 */
export function planOptions(input: {
	current: Plan;
	extraStorage?: ServerExtraStorage | null;
	game: GameDefinition;
	location: LocationId;
	plans: readonly Plan[];
	/** Live sale pauses (a paused plan cannot be the target). */
	salePauses?: SalePauses;
}): PlanOption[] {
	const { extraStorage } = input;
	// Targets at the server's location's prices and server type. `current`
	// has them already: a second pass would raise its price twice (#226).
	return input.plans.map((base) => {
		const plan =
			base.id === input.current.id
				? input.current
				: planInLocation(base, input.location);
		const check = validatePlanChange({
			current: input.current,
			currentVolumeGb: extraStorage?.dataDiskGb,
			game: input.game,
			location: input.location,
			target: plan,
		});
		// The price watch paused new sales of this plan in the server's zone.
		const paused =
			plan.id !== input.current.id &&
			isPlanPaused(input.salePauses ?? NO_SALE_PAUSES, plan.id, input.location);
		if (!extraStorage) {
			return { check, extraStorageGb: 0, paused, plan };
		}
		return {
			...planChangeWithExtraStorage({
				allowed: extraStorage.allowed,
				check,
				current: input.current,
				dataDiskGb: extraStorage.dataDiskGb,
				target: plan,
			}),
			paused,
			plan,
		};
	});
}

/** The Plan card's opening sentence. */
export function planCardDescription(
	server: Pick<GameServerDto, "trial">,
	plan: Plan,
	extraStorage: ServerExtraStorage | null
): string {
	if (server.trial) {
		return `You're on a free trial of ${plan.name}. Billing starts when you pick a plan.`;
	}
	const disks = extraStorage?.allowed
		? "Disks only grow, so a smaller plan keeps your data disk and adds extra storage for the difference."
		: "Disks only grow, so smaller-disk plans aren't offered.";
	return `You're on ${plan.name}. ${disks}`;
}

/** Short note on a plan choice that adds extra storage ("+47 GB extra storage"). */
export function extraStorageChoiceNote(
	option: PlanOption,
	billingMode: GameServerDto["billing"]["mode"]
): string | null {
	if (!option.check.ok || option.extraStorageGb === 0) {
		return null;
	}
	const note = `Keeps your data, +${option.extraStorageGb} GB extra storage`;
	if (billingMode === "free") {
		return note;
	}
	return `${note} (${formatCents(extraStorageMonthlyCents(option.extraStorageGb))} a month)`;
}

/**
 * Plain words on extra storage for the confirmation dialog, or null when
 * the change does not touch it. Numbers come from the shared helpers.
 */
export function planChangeExtraStorageText(input: {
	billingMode: GameServerDto["billing"]["mode"];
	extraStorage: ServerExtraStorage | null;
	option: PlanOption | undefined;
}): { sentence: string; total: string | null } | null {
	const { billingMode, extraStorage, option } = input;
	if (!(extraStorage && option?.check.ok)) {
		return null;
	}
	const extraGb = option.extraStorageGb;
	const sentence = extraStorageSentence({
		currentExtraGb: extraStorage.currentExtraGb,
		dataDiskGb: extraStorage.dataDiskGb,
		extraGb,
		mode: billingMode,
		target: option.plan,
	});
	if (!sentence) {
		return null;
	}
	return {
		sentence,
		total: planChangeTotal(option.plan, extraGb, billingMode),
	};
}

/**
 * The new price with extra storage: a monthly total with subscription
 * billing; with usage billing the plan is billed by the hour while running,
 * so the extra storage is named next to it. Null without billing.
 */
export function planChangeTotal(
	target: Plan,
	extraGb: number,
	billingMode: GameServerDto["billing"]["mode"]
): string | null {
	const extraCents = extraStorageMonthlyCents(extraGb);
	if (billingMode === "subscription") {
		return `New monthly total: ${formatCents(target.priceMonthlyCents + extraCents)} a month.`;
	}
	if (billingMode !== "usage") {
		return null;
	}
	const running = `${formatRate(target.priceHourlyCents)} an hour while running`;
	if (extraGb === 0) {
		return `New price: ${running}, with no extra storage.`;
	}
	return `New price: ${running}, plus ${formatCents(extraCents)} a month for extra storage.`;
}

/**
 * The GB of extra storage the API asked for in a 409
 * `extra_storage_changed` (the data disk changed since the page loaded),
 * else null.
 */
export function extraStorageChangedGb(error: unknown): number | null {
	if (
		!(error instanceof ApiRequestError) ||
		error.code !== "extra_storage_changed"
	) {
		return null;
	}
	const { details } = error;
	if (
		typeof details === "object" &&
		details !== null &&
		"extraStorageGb" in details &&
		typeof details.extraStorageGb === "number"
	) {
		return details.extraStorageGb;
	}
	return null;
}

export type DiffDirection = "up" | "down" | "same";

export interface PlanDiffRow {
	direction: DiffDirection;
	from: string;
	label: string;
	to: string;
}

function direction(from: number, to: number): DiffDirection {
	if (to > from) {
		return "up";
	}
	return to < from ? "down" : "same";
}

/** Side-by-side spec comparison; price per month or per hour by billing mode. */
export function planDiff(
	current: Plan,
	target: Plan,
	billingMode: GameServerDto["billing"]["mode"],
	/** v5 B1: a move from a retired plan to its successor keeps the larger Volume. */
	keepsLargerVolume = false,
	/** The server's real data disk when the API sends it (extra storage). */
	dataDiskGb?: number
): PlanDiffRow[] {
	const currentVolumeGb = Math.max(current.volumeGb, dataDiskGb ?? 0);
	const targetVolumeGb = keepsLargerVolume
		? Math.max(currentVolumeGb, target.volumeGb)
		: target.volumeGb;
	const rows: PlanDiffRow[] = [
		{
			direction: direction(current.vcpu, target.vcpu),
			from: `${current.vcpu} vCPU`,
			label: "CPU",
			to: `${target.vcpu} vCPU`,
		},
		{
			direction: direction(current.memoryMb, target.memoryMb),
			from: formatMemory(current.memoryMb),
			label: "Memory",
			to: formatMemory(target.memoryMb),
		},
		{
			direction: direction(current.diskGb, target.diskGb),
			from: `${current.diskGb} GB`,
			label: "System disk",
			to: `${target.diskGb} GB`,
		},
		{
			direction: direction(currentVolumeGb, targetVolumeGb),
			from: `${currentVolumeGb} GB`,
			label: "Data volume",
			to: keepsLargerVolume
				? `${targetVolumeGb} GB (kept)`
				: `${targetVolumeGb} GB`,
		},
	];
	if (billingMode === "usage") {
		rows.push({
			direction: direction(current.priceHourlyCents, target.priceHourlyCents),
			from: `${formatRate(current.priceHourlyCents)}/h`,
			label: "Price running",
			to: `${formatRate(target.priceHourlyCents)}/h`,
		});
	} else if (billingMode === "subscription") {
		rows.push({
			direction: direction(current.priceMonthlyCents, target.priceMonthlyCents),
			from: `${formatCents(current.priceMonthlyCents)}/mo`,
			label: "Price",
			to: `${formatCents(target.priceMonthlyCents)}/mo`,
		});
	}
	return rows;
}

/**
 * Plans offered in the plan picker (v5 B1): every plan on sale, plus the
 * current one when it is retired (shown as current, never as a target).
 */
export function planChoices(current: Plan, sellable: readonly Plan[]): Plan[] {
	return current.sellable ? [...sellable] : [current, ...sellable];
}

/**
 * The free move off a retired plan, or null when the plan is on sale or the
 * successor is not sold in the server's location (e.g. Large Dedicated in Ashburn).
 */
export function retiredPlanSuccessor(
	current: Plan,
	lookup: (id: string) => Plan | undefined,
	location: LocationId
): Plan | null {
	if (current.sellable || !current.successorPlanId) {
		return null;
	}
	const successor = lookup(current.successorPlanId);
	if (!(successor?.sellable && planBillableIn(successor, location))) {
		return null;
	}
	// #215: the price of the server's own location, as in the plan picker.
	return planInLocation(successor, location);
}

/** Statuses in which the API accepts a plan change. */
const CHANGEABLE = new Set<GameServerDto["status"]>([
	"active",
	"installing",
	"hibernated",
	"unreachable",
	"error",
]);

/** #212: a cancelled plan runs until its paid period ends, unchanged. */
const planEnds = (server: Pick<GameServerDto, "billing">): boolean =>
	server.billing?.mode === "subscription" &&
	server.billing.cancelAtPeriodEnd === true;

export function canChangePlanNow(server: GameServerDto): boolean {
	return (
		CHANGEABLE.has(server.status) && !server.pendingPlanId && !planEnds(server)
	);
}

/** Why the plan cannot be changed now, next to the disabled button. */
export function planChangeBlockedText(
	server: Pick<GameServerDto, "billing">
): string {
	return planEnds(server)
		? "This plan is set to end. To change it, first resume it under Manage billing."
		: "The plan can be changed once the server is running or hibernated.";
}

/** Text of the confirmation dialog. */
export function planChangeNotice(
	server: GameServerDto,
	target: Plan,
	billingMode: GameServerDto["billing"]["mode"]
): string {
	const billing =
		billingMode === "subscription"
			? " Billing is prorated for the rest of this billing period."
			: "";
	if (server.status === "hibernated") {
		return `The change applies on next wake: the server starts on ${target.name} the next time it wakes.${billing}`;
	}
	return `Your server goes to sleep and wakes up on ${target.name} (about 2 to 4 minutes). Players are disconnected during the switch.${billing}`;
}

/**
 * Checkout URL from a 402 `checkout_required` plan change (a trial server
 * under subscription billing must pay through Polar first), else null.
 */
export function trialUpgradeCheckoutUrl(error: unknown): string | null {
	if (
		!(error instanceof ApiRequestError) ||
		error.code !== "checkout_required"
	) {
		return null;
	}
	const { details } = error;
	if (
		typeof details === "object" &&
		details !== null &&
		"checkoutUrl" in details &&
		typeof details.checkoutUrl === "string" &&
		details.checkoutUrl.length > 0
	) {
		return details.checkoutUrl;
	}
	return null;
}
