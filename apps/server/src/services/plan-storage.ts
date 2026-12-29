import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerPlanStorage } from "@alchemy/db/models/game-server-plan-storage";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	MAX_PLAN_STORAGE_GB,
	PLAN_STORAGE_STEP_GB,
	type PlanStorageApplyInput,
	type PlanStorageApplyResult,
	type PlanStorageDto,
	type PlanStorageInput,
	type PlanStorageQuote,
	type PlanStorageRefusal,
	planStorageOwed,
	planStorageRefusal,
	planStorageWaiting,
	quotePlanStorage,
} from "@alchemy/shared/plan-storage";
import { getPlan, planTakesAddons } from "@alchemy/shared/plans";

import type { PlanStoragePayments } from "../billing/plan-storage-polar";
import { ApiHttpError, conflict, serviceUnavailable } from "../lib/errors";
import type { JobQueue } from "../provisioner/queue";
import { logActivity } from "./activity";
import type { PlanAddonsCaller } from "./plan-addons";
import { assertPlanRestartAllowed, PLAN_CHANGEABLE } from "./plan-change";
import {
	growthRestarts,
	restartToGrow,
	settlePlanStorage,
} from "./plan-storage-stack";
import type { PlanStorageStore } from "./plan-storage-store";
import type { ServerStore } from "./server-store";

/** Jobs that must not overlap a restart of the server. */
const BLOCKING_JOBS = [
	"deploy",
	"redeploy",
	"wake",
	"hibernate",
	"destroy",
] as const;

export interface PlanStorageServiceDeps {
	/** Price per GB a month; null: no price is set, so nothing is sold. */
	centsPerGb: number | null;
	/** Whether the platform can grow this server's disk on its own bill. */
	growable: (server: GameServerDoc) => boolean;
	now?: () => Date;
	/** Whether the platform sells extra storage (`planStorageOffered`). */
	offered: boolean;
	/** Null without Polar: nothing can be bought. */
	payments: PlanStoragePayments | null;
	platformMode: BillingMode;
	queue: Pick<JobQueue, "enqueue" | "hasPendingJob" | "startsPaused">;
	record?: typeof logActivity;
	/** Updates the server record (desired state of a restart). */
	serverStore: Pick<ServerStore, "update">;
	store: PlanStorageStore;
}

/** The smallest amount that adds storage, or pays for the disk again. */
function nextGb(stored: GameServerPlanStorage): number {
	if (planStorageOwed(stored)) {
		return stored.diskGb;
	}
	const steps = Math.floor(stored.gb / PLAN_STORAGE_STEP_GB) + 1;
	return steps * PLAN_STORAGE_STEP_GB;
}

function paymentState(
	stored: GameServerPlanStorage
): PlanStorageDto["payment"] {
	if (planStorageOwed(stored) || (stored.gb > 0 && stored.lapsedAt)) {
		return "due";
	}
	return stored.gb > 0 ? "paid" : "none";
}

/**
 * Extra storage of a server on a monthly plan (#82): its state, the quote
 * of a change and the change itself. The rules are in
 * `@alchemy/shared/plan-storage`; this class loads, checks, takes the
 * payment and only then lets the disk grow.
 */
export class PlanStorageService {
	private readonly deps: PlanStorageServiceDeps;

	constructor(deps: PlanStorageServiceDeps) {
		this.deps = deps;
	}

	private now(): Date {
		return this.deps.now?.() ?? new Date();
	}

	private monthlyPlan(server: GameServerDoc): boolean {
		const { billing, trial } = server;
		return (
			this.deps.platformMode === "subscription" &&
			billing?.mode === "subscription" &&
			Boolean(billing.subscriptionId) &&
			!billing.flex &&
			trial?.active !== true
		);
	}

	private refusal(
		server: GameServerDoc,
		stored: GameServerPlanStorage,
		targetGb: number
	): PlanStorageRefusal | null {
		const plan = getPlan(server.planId);
		return planStorageRefusal({
			centsPerGb: this.deps.centsPerGb,
			current: stored,
			growable: this.deps.growable(server),
			isExtraServer: Boolean(server.extraServerOf),
			monthlyPlan: this.monthlyPlan(server),
			offered: this.deps.offered,
			planSold: Boolean(plan && planTakesAddons(plan)),
			subscribed: stored.subscriptionId !== null,
			targetGb,
		});
	}

	/** `GET /plan-storage`. */
	async state(server: GameServerDoc): Promise<PlanStorageDto> {
		const stored = await this.deps.store.get(server._id.toString());
		const refusal = this.refusal(server, stored, nextGb(stored));
		const { centsPerGb } = this.deps;
		return {
			available: refusal === null,
			diskGb: stored.diskGb,
			gb: stored.gb,
			includedGb: getPlan(server.planId)?.volumeGb ?? 0,
			maxGb: MAX_PLAN_STORAGE_GB,
			minGb: Math.max(stored.gb, stored.diskGb),
			monthlyCents: stored.gb * (centsPerGb ?? 0),
			monthlyCentsPerGb: centsPerGb,
			offered:
				this.deps.offered && centsPerGb !== null && this.deps.growable(server),
			payment: paymentState(stored),
			pendingCheckout: stored.checkoutId !== null,
			periodEnd: stored.periodEnd?.toISOString() ?? null,
			resize: planStorageWaiting(stored) ? "waiting" : "done",
			stepGb: PLAN_STORAGE_STEP_GB,
			unavailableReason: refusal?.message ?? null,
		};
	}

	private payments(): PlanStoragePayments {
		const { payments } = this.deps;
		if (!payments) {
			throw serviceUnavailable(
				"Billing is not configured",
				"billing_not_configured"
			);
		}
		return payments;
	}

	/**
	 * End of the period the storage is paid for, from Polar: the difference
	 * is charged up to it. Refused while Polar and the record disagree, so a
	 * change is never priced from an old amount.
	 */
	private async livePeriodEnd(
		subscriptionId: string,
		gb: number
	): Promise<Date> {
		const live = await this.payments().current(subscriptionId);
		if (live.status !== "active") {
			throw conflict(
				"The last payment of the extra storage failed. Pay it in the billing portal first",
				"plan_storage_unpaid"
			);
		}
		if (live.ending) {
			throw conflict(
				"The extra storage is set to end. Resume it in the billing portal first",
				"plan_storage_ending"
			);
		}
		if (Math.min(live.seats ?? 0, MAX_PLAN_STORAGE_GB) !== gb) {
			throw conflict(
				"A payment for extra storage is still being processed. Try again in a moment",
				"plan_storage_syncing"
			);
		}
		if (!live.periodEnd || live.periodEnd <= this.now()) {
			throw conflict(
				"The extra storage is being renewed. Try again in a moment",
				"plan_storage_renewing"
			);
		}
		return live.periodEnd;
	}

	private async quoteFor(
		server: GameServerDoc,
		targetGb: number
	): Promise<{ quote: PlanStorageQuote; stored: GameServerPlanStorage }> {
		const stored = await this.deps.store.get(server._id.toString());
		const refusal = this.refusal(server, stored, targetGb);
		if (refusal) {
			throw new ApiHttpError(409, refusal.code, refusal.message);
		}
		const { centsPerGb } = this.deps;
		if (centsPerGb === null) {
			// The refusal above says so already; this keeps the type honest.
			throw conflict("Extra storage has no price", "plan_storage_not_offered");
		}
		const changes = targetGb !== stored.gb;
		const periodEnd =
			changes && stored.subscriptionId
				? await this.livePeriodEnd(stored.subscriptionId, stored.gb)
				: null;
		const quote = quotePlanStorage({
			centsPerGb,
			currentGb: stored.gb,
			now: this.now(),
			periodEnd,
			restarts:
				(changes || planStorageWaiting(stored)) &&
				growthRestarts(server.status),
			targetGb,
		});
		return { quote, stored };
	}

	/** `POST /plan-storage/quote`: what it costs; nothing is changed. */
	async quote(
		server: GameServerDoc,
		input: PlanStorageInput
	): Promise<PlanStorageQuote> {
		return (await this.quoteFor(server, input.storageGb)).quote;
	}

	private async assertCanChange(server: GameServerDoc): Promise<void> {
		const status = server.suspendedAt ? "suspended" : server.status;
		if (
			server.suspendedAt ||
			server.desiredState === "deleted" ||
			!PLAN_CHANGEABLE.has(server.status)
		) {
			throw conflict(
				`Extra storage cannot be changed while the server is ${status}`,
				"invalid_state"
			);
		}
		const serverId = server._id.toString();
		if (await this.deps.queue.hasPendingJob(serverId, [...BLOCKING_JOBS])) {
			throw conflict(
				"Wait for the running infrastructure job to finish, then retry",
				"invalid_state"
			);
		}
		// The disk grows with a restart: refused while starts are paused.
		assertPlanRestartAllowed(this.deps.queue, server);
	}

	/** `PUT /plan-storage`: pay, then grow the disk. */
	async apply(
		server: GameServerDoc,
		input: PlanStorageApplyInput,
		caller: PlanAddonsCaller
	): Promise<PlanStorageApplyResult> {
		const { quote, stored } = await this.quoteFor(server, input.storageGb);
		if (input.acceptedDueNowCents !== quote.dueNowCents) {
			throw new ApiHttpError(
				409,
				"quote_changed",
				"The price changed. Check the new amount and confirm again.",
				{ dueNowCents: quote.dueNowCents }
			);
		}
		if (quote.kind === "none" && !planStorageWaiting(stored)) {
			return { checkoutUrl: null, state: await this.state(server) };
		}
		await this.assertCanChange(server);
		let checkoutUrl: string | null = null;
		if (quote.kind === "none") {
			// Paid already, but the disk did not grow: try again, free of charge.
			await restartToGrow(this.stack(), server);
		} else {
			// Before any money moves, so a refusal leaves everything as it was.
			await this.payments().assertCanBuy(caller.id);
			if (quote.kind === "checkout") {
				checkoutUrl = await this.checkout(server, quote.afterGb, caller);
			} else {
				await this.raise(server, stored, quote);
			}
		}
		await (this.deps.record ?? logActivity)({
			message: checkoutUrl
				? `Checkout opened for ${quote.afterGb} GB extra storage`
				: `Extra storage: ${quote.afterGb} GB`,
			metadata: { dueNowCents: quote.dueNowCents, kind: quote.kind },
			serverId: server._id.toString(),
			type: "server.plan_addons",
			userId: caller.id,
		});
		return { checkoutUrl, state: await this.state(server) };
	}

	private stack() {
		return {
			now: () => this.now(),
			queue: this.deps.queue,
			records: this.deps.store,
			store: this.deps.serverStore,
		};
	}

	/** The first GB: nothing changes until the checkout is paid. */
	private async checkout(
		server: GameServerDoc,
		gb: number,
		caller: PlanAddonsCaller
	): Promise<string> {
		const checkout = await this.payments().checkout({
			gb,
			server,
			user: caller,
		});
		await this.deps.store.patch(server._id.toString(), {
			checkoutId: checkout.id,
			pendingGb: gb,
		});
		return checkout.url;
	}

	/** More GB on the subscription: charged first, then stored and added. */
	private async raise(
		server: GameServerDoc,
		stored: GameServerPlanStorage,
		quote: PlanStorageQuote
	): Promise<void> {
		const { subscriptionId } = stored;
		if (!subscriptionId) {
			throw conflict("The extra storage has no subscription", "invalid_state");
		}
		await this.payments().raise(subscriptionId, quote.afterGb);
		const paid = {
			gb: quote.afterGb,
			lapsedAt: null,
			periodEnd: quote.periodEnd ? new Date(quote.periodEnd) : null,
		};
		const saved = await this.deps.store.patch(server._id.toString(), paid, {
			gb: stored.gb,
			subscriptionId,
		});
		if (saved) {
			await settlePlanStorage(this.stack(), server, stored, {
				...stored,
				...paid,
			});
		}
		// Not saved: the payment's webhook came first and did both.
	}
}
