import type { GameServerDto } from "@alchemy/shared/api";
import type { InstalledCatalogPrices } from "@alchemy/shared/catalog-prices";
import { getPlan, type Plan } from "@alchemy/shared/plans";

import { planPriceLabel } from "@/lib/plans-view";
import { isTransitional } from "@/lib/server-status";

/**
 * The upgrade of a free trial server: what the Plan card says before the
 * checkout (#275) and what the page after it shows (#276).
 */

type ServerBillingMode = GameServerDto["billing"]["mode"];
/** How the platform bills; null until the catalog says so. */
type PlatformBillingMode = InstalledCatalogPrices["billingMode"];

/**
 * How a plan picked now is billed. A trial server itself is billed as
 * "free", so its next plan goes by how the platform bills.
 */
export function planPaymentMode(
	server: Pick<GameServerDto, "billing" | "trial">,
	platformMode: PlatformBillingMode
): ServerBillingMode {
	return server.trial && platformMode ? platformMode : server.billing.mode;
}

/** Whether a new plan opens the checkout: a trial where plans cost money. */
export function upgradeNeedsCheckout(
	server: Pick<GameServerDto, "trial">,
	platformMode: PlatformBillingMode
): boolean {
	return Boolean(server.trial) && (platformMode ?? "free") !== "free";
}

/** Whether nobody pays for this server, also not after a change of plan. */
export function nothingToPay(
	server: Pick<GameServerDto, "billing" | "trial">,
	platformMode: PlatformBillingMode
): boolean {
	if (server.trial && platformMode === null) {
		return false;
	}
	return planPaymentMode(server, platformMode) === "free";
}

/** The plan as it is paid for during the trial, for the comparison. */
export function trialPlan(plan: Plan): Plan {
	return { ...plan, priceHourlyCents: 0, priceMonthlyCents: 0 };
}

/** The confirmation of an upgrade that is paid for on the checkout page. */
export function trialUpgradeNotice(
	server: Pick<GameServerDto, "status">,
	target: Plan,
	mode: ServerBillingMode
): string {
	const price = planPriceLabel(target, mode);
	const cost = mode === "usage" ? `${price} while it runs` : price;
	const move =
		server.status === "hibernated"
			? `starts on ${target.name} the next time it wakes`
			: `moves to ${target.name} (about 2 to 4 minutes, players are disconnected)`;
	return `${target.name} costs ${cost}. You pay on the checkout page first. Then your free trial ends and your server ${move}.`;
}

type MarkStorage = Pick<Storage, "getItem" | "setItem">;

const markKey = (serverId: string) => `alchemy:trial-upgrade:${serverId}`;

function tabStorage(): MarkStorage | null {
	try {
		return typeof window === "undefined" ? null : window.sessionStorage;
	} catch {
		return null;
	}
}

/**
 * Remembers in this tab, before it leaves for the checkout, which plan the
 * trial was on. The payment can arrive before the reader is back: nothing on
 * the server then tells an upgrade from a new server.
 */
export function markTrialUpgrade(
	server: Pick<GameServerDto, "id" | "planId">,
	storage: MarkStorage | null = tabStorage()
): void {
	try {
		storage?.setItem(markKey(server.id), server.planId);
	} catch {
		// Storage unavailable: the page still sees an upgrade by its trial.
	}
}

/** The trial's plan when this tab left for the upgrade's checkout, or null. */
export function readTrialUpgrade(
	serverId: string,
	storage: MarkStorage | null = tabStorage()
): string | null {
	try {
		return storage?.getItem(markKey(serverId)) ?? null;
	} catch {
		return null;
	}
}

/**
 * `paying`: the payment is not confirmed, the trial still runs. `moving`: it
 * arrived and the server is on its way to the new plan.
 */
export type TrialUpgradePhase = "done" | "failed" | "moving" | "paying";

/** Statuses that say more than the upgrade does. */
const NOT_AN_UPGRADE = new Set<GameServerDto["status"]>([
	"deleted",
	"deleting",
	"pending_payment",
	"suspended",
]);

/**
 * How far a paid trial upgrade is, or null when the server is not one.
 * `fromPlanId` is the trial's plan, once known: the new plan is another one.
 */
export function trialUpgradePhase(
	server: Pick<GameServerDto, "pendingPlanId" | "planId" | "status" | "trial">,
	fromPlanId: string | null
): TrialUpgradePhase | null {
	if (NOT_AN_UPGRADE.has(server.status)) {
		return null;
	}
	if (server.trial) {
		return "paying";
	}
	if (fromPlanId === null) {
		return null;
	}
	if (server.status === "error") {
		return "failed";
	}
	const moving =
		Boolean(server.pendingPlanId) ||
		server.planId === fromPlanId ||
		isTransitional(server);
	return moving ? "moving" : "done";
}

/** Whether the page has to look again. */
export function trialUpgradeRuns(phase: TrialUpgradePhase): boolean {
	return phase === "moving" || phase === "paying";
}

export const TRIAL_UPGRADE_STEPS = [
	"Payment confirmed",
	"Server on its new plan",
] as const;

/** The step of {@link TRIAL_UPGRADE_STEPS} that is running, -1 while unpaid. */
export function trialUpgradeStep(phase: TrialUpgradePhase): number {
	if (phase === "paying") {
		return -1;
	}
	return phase === "done" ? TRIAL_UPGRADE_STEPS.length : 1;
}

export interface ProgressCopy {
	body: string;
	title: string;
}

/** While Polar has not confirmed the payment, of any server. */
export function confirmingPaymentCopy(slow: boolean): ProgressCopy {
	return {
		body: slow
			? "Payment confirmation is taking longer than usual. You can leave this page. We'll keep going in the background."
			: "Waiting for Polar to confirm your payment. This usually takes a few seconds.",
		title: "Confirming your payment…",
	};
}

export function trialUpgradeCopy(
	server: Pick<
		GameServerDto,
		"pendingPlanId" | "planId" | "status" | "statusMessage"
	>,
	phase: TrialUpgradePhase,
	slowPayment: boolean
): ProgressCopy {
	if (phase === "paying") {
		return confirmingPaymentCopy(slowPayment);
	}
	if (phase === "failed") {
		return {
			body:
				server.statusMessage ??
				"The server could not start on its new plan. Open the server to try again, or use Get help there to reach support.",
			title: "Your payment arrived, but the server did not start",
		};
	}
	if (phase === "moving") {
		const next = server.pendingPlanId && getPlan(server.pendingPlanId)?.name;
		return {
			body: `Your free trial is over and the server is moving to ${next || "its new plan"} with all its files. This usually takes a few minutes. You can safely leave this page.`,
			title: "Your payment arrived",
		};
	}
	const name = getPlan(server.planId)?.name ?? "its new plan";
	return {
		body:
			server.status === "hibernated"
				? `Your free trial is over. The server starts on ${name} the next time it wakes, with all its files.`
				: `Your free trial is over and the server is on ${name}, with all its files.`,
		title: "Your plan is on",
	};
}
