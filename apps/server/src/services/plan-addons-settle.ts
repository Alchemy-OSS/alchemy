import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerPlanAddons } from "@alchemy/db/models/game-server-plan-addons";
import {
	EXTRA_MEMORY_ADDON_ID,
	type PlanAddonId,
	type PlanAddonQuoteLine,
	type PlanAddonsQuote,
	proratedCents,
} from "@alchemy/shared/plan-addons";

import type { PlanAddonPayments } from "../billing/plan-addon-polar";
import { serviceUnavailable } from "../lib/errors";
import type { PlanAddonsStore } from "./plan-addons-store";

/** The money side of one add-on on a server's record. */
export interface AddonMoney {
	periodEnd: Date | null;
	subscriptionId: string | null;
	/**
	 * Cents that wait for the next invoice (a credit is negative): Polar puts
	 * a change in the middle of a period on it. Zero once that period is over.
	 */
	waitingCents: number;
}

export function addonMoney(
	addonId: PlanAddonId,
	stored: GameServerPlanAddons,
	now = new Date()
): AddonMoney {
	const memory = addonId === EXTRA_MEMORY_ADDON_ID;
	const periodEnd = memory ? stored.memoryPeriodEnd : stored.serversPeriodEnd;
	const until = memory ? stored.memoryWaitingUntil : stored.serversWaitingUntil;
	const waits =
		periodEnd && periodEnd > now && until?.getTime() === periodEnd.getTime();
	const cents = memory ? stored.memoryWaitingCents : stored.serversWaitingCents;
	return {
		periodEnd,
		subscriptionId: memory
			? stored.memorySubscriptionId
			: stored.serversSubscriptionId,
		waitingCents: waits ? cents : 0,
	};
}

/** What changes on the record of one add-on; the rest stays as it is. */
type AddonPatch = Partial<AddonMoney> & { units?: number };

const defined = <T extends object>(patch: T): Partial<T> =>
	Object.fromEntries(
		Object.entries(patch).filter(([, value]) => value !== undefined)
	) as Partial<T>;

/** The record's fields of one add-on. */
function addonPatch(
	addonId: PlanAddonId,
	patch: AddonPatch,
	currentPeriodEnd: Date | null
): Partial<GameServerPlanAddons> {
	const { periodEnd, subscriptionId, units, waitingCents } = patch;
	const waitingUntil = waitingCents ? currentPeriodEnd : null;
	const until = waitingCents === undefined ? undefined : waitingUntil;
	return addonId === EXTRA_MEMORY_ADDON_ID
		? defined({
				extraMemoryGb: units,
				memoryPeriodEnd: periodEnd,
				memorySubscriptionId: subscriptionId,
				memoryWaitingCents: waitingCents,
				memoryWaitingUntil: until,
			})
		: defined({
				extraServers: units,
				serversPeriodEnd: periodEnd,
				serversSubscriptionId: subscriptionId,
				serversWaitingCents: waitingCents,
				serversWaitingUntil: until,
			});
}

const ENDED = {
	periodEnd: null,
	subscriptionId: null,
	units: 0,
	waitingCents: 0,
} as const;

interface PlanAddonsPayer {
	email: string;
	id: string;
	name?: string | null;
}

interface SettleDeps {
	now: Date;
	/** Null without Polar. */
	payments: PlanAddonPayments | null;
	store: PlanAddonsStore;
}

/** What one line needs: its add-on's record and the payments. */
interface LineContext {
	line: PlanAddonQuoteLine;
	money: AddonMoney;
	now: Date;
	payments: PlanAddonPayments;
	save: (patch: AddonPatch) => Promise<void>;
	serverId: string;
	store: PlanAddonsStore;
}

/** Fewer or more units: the difference waits for the next invoice. */
async function changeSeats(
	context: LineContext,
	subscriptionId: string
): Promise<void> {
	const { line, money, payments, save } = context;
	await payments.setSeats(subscriptionId, line.afterQuantity);
	await save({
		units: line.afterQuantity,
		waitingCents: money.waitingCents + line.dueNowCents,
	});
}

/**
 * The add-on is removed while more is waiting for its next invoice than its
 * unused days are worth. Down to one unit (Polar credits the others on that
 * invoice), then the subscription ends with its period, once the invoice is
 * sent. The unused days of the last unit are refunded. Every step is saved,
 * so a failure in between leaves a record that is true and can be retried.
 */
async function removeOwing(
	context: LineContext,
	subscriptionId: string
): Promise<boolean> {
	const { line, money, now, payments, save, serverId, store } = context;
	let waiting = money.waitingCents;
	if (line.beforeQuantity > 1 && money.periodEnd) {
		const unitCents = -line.monthlyChangeCents / line.beforeQuantity;
		await payments.setSeats(subscriptionId, 1, { removing: true });
		waiting += proratedCents({
			afterMonthlyCents: unitCents,
			beforeMonthlyCents: line.beforeQuantity * unitCents,
			now,
			periodEnd: money.periodEnd,
		});
		await save({ units: 1, waitingCents: waiting });
	}
	await payments.close(subscriptionId);
	const { closingSubscriptionIds } = await store.get(serverId);
	await store.patch(serverId, {
		closingSubscriptionIds: [...closingSubscriptionIds, subscriptionId],
	});
	await save(ENDED);
	return await payments.refund(subscriptionId, waiting - line.dueNowCents);
}

/** One line of the quote that is not a checkout; false: a refund failed. */
async function settleLine(context: LineContext): Promise<boolean> {
	const { line, money, payments, save } = context;
	const { subscriptionId } = money;
	if (!subscriptionId) {
		await save({ units: line.afterQuantity });
		return true;
	}
	if (line.kind === "refund") {
		const refunded = await payments.end(
			subscriptionId,
			Math.max(0, -line.dueNowCents)
		);
		await save(ENDED);
		return refunded;
	}
	if (line.afterQuantity === 0) {
		return await removeOwing(context, subscriptionId);
	}
	await changeSeats(context, subscriptionId);
	return true;
}

/** The first units are paid in a checkout; returns its address. */
async function openCheckout(
	payments: PlanAddonPayments,
	store: PlanAddonsStore,
	line: PlanAddonQuoteLine,
	buyer: { server: GameServerDoc; user: PlanAddonsPayer }
): Promise<string> {
	const { addonId, afterQuantity: quantity } = line;
	const { id, url } = await payments.checkout({ addonId, quantity, ...buyer });
	await store.patch(
		buyer.server._id.toString(),
		addonId === EXTRA_MEMORY_ADDON_ID
			? { memoryCheckoutId: id, memoryPendingGb: quantity }
			: { serversCheckoutId: id, serversPendingCount: quantity }
	);
	return url;
}

/**
 * Pay for a confirmed change and store the new counts, one add-on after the
 * other: the money of each moves first, so a failure leaves its record as
 * it was. A checkout only opens here; its units come once it is paid.
 */
export async function settlePlanAddons(
	deps: SettleDeps,
	server: GameServerDoc,
	quote: PlanAddonsQuote,
	user: PlanAddonsPayer
): Promise<{ checkoutUrl: string | null; refundFailed: boolean }> {
	const { now, payments, store } = deps;
	const serverId = server._id.toString();
	const stored = await store.get(serverId);
	const raises = quote.after.monthlyCents > quote.before.monthlyCents;
	if (raises || quote.lines.some((line) => line.kind === "checkout")) {
		// Before any seat change, so a refusal leaves everything as it was.
		await payments?.assertCanBuy(user.id);
	}
	let checkoutUrl: string | null = null;
	let refundFailed = false;
	for (const line of quote.lines) {
		if (line.kind === "none") {
			continue;
		}
		const { addonId } = line;
		const money = addonMoney(addonId, stored, now);
		const save = (patch: AddonPatch) =>
			store.patch(serverId, addonPatch(addonId, patch, money.periodEnd));
		if (line.kind === "free" || line.kind === "hourly") {
			await save({ units: line.afterQuantity });
			continue;
		}
		if (!payments) {
			throw serviceUnavailable(
				"Billing is not configured",
				"billing_not_configured"
			);
		}
		if (line.kind === "checkout") {
			checkoutUrl = await openCheckout(payments, store, line, { server, user });
			continue;
		}
		const settled = await settleLine({
			line,
			money,
			now,
			payments,
			save,
			serverId,
			store,
		});
		refundFailed ||= !settled;
	}
	return { checkoutUrl, refundFailed };
}
