import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	getPlan,
	type LocationId,
	type Plan,
	STATIC_IP_ADDON,
} from "@alchemy/shared/plans";
import { ADDON_HANDLERS, type AddonHandler, addonHandler } from "../addons";
import { staticIpHandler } from "../addons/static-ip";
import { ApiHttpError, conflict, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { JobQueue } from "../provisioner/queue";
import { logActivity } from "../services/activity";
import type { ServerStore } from "../services/server-store";
import { withAccountBillingEvents } from "./account-billing-events";
import {
	type AccountUnpaidDeps,
	assertAccountSettled,
	flagFailedPayment,
	flagUnpaidOrder,
	mongoUnpaidInvoices,
	settlePaidOrder,
	settleRecoveredSubscription,
	type UnpaidInvoicePort,
} from "./account-unpaid";
import { withServerId } from "./checkout-url";
import { type FirstPaymentDeps, queueFirstDeploy } from "./first-payment";
import { lapseIsStale } from "./lapse-order";
import { assertCheckoutReplaceable, partnerCheckout } from "./partner-checkout";
import { type PaymentEvent, verifyBinding } from "./payment-binding";
import {
	endPlanSubscription,
	notePlanDifference,
	planDifferenceWaits,
} from "./plan-difference";
import { planProductId, productPaysForPlan } from "./plan-products";
import { checkoutCustomer } from "./polar-shared-customer";
import { endRefundedPlan } from "./refunds";
import {
	handleRejectedPayment,
	type RejectedPaymentDeps,
} from "./rejected-payment";
import { revokeLater } from "./revoke-outbox";
import { changeableSubscription, recordEnding } from "./subscription-ending";
import { liftSuspension, serversSharing, suspendServer } from "./suspension";
import {
	bindPayment,
	trialPlans,
	trialUpgradePlan,
} from "./trial-upgrade-checkouts";
import {
	assertPlanChangePaid,
	billingAllowsRun,
	releaseEndedPlan,
} from "./unpaid-plan";
import { owesUsageInvoice, recoverPaidServer } from "./unpaid-recheck";
import {
	boundServer,
	endUsageSubscription,
	failedUsageOrder,
	joinUsageAccount,
	USAGE_PRODUCT_SLUG,
} from "./usage-account";
import { valueProductId } from "./value-products";

const log = createLogger("billing");

/** Subscription statuses that lock the server (suspend + hibernate). */
const LAPSED_STATUSES = new Set([
	"past_due",
	"unpaid",
	"canceled",
	"incomplete_expired",
]);

/** Lapsed statuses caused by a failed payment (notified as `billing.payment_failed`). */
const PAYMENT_FAILED_STATUSES = new Set(["past_due", "unpaid"]);

/**
 * Proration of a plan change made through the app (`changePlan`), passed
 * explicitly so the result does not depend on the organisation's default.
 * Money review #14: `prorate` applies the new product now and adds the
 * prorated difference to the subscription's next invoice, instead of
 * `invoice`, which charged every upgrade at once as its own order with its
 * own payment fee. An upgrade is delivered before its difference is paid;
 * if the next invoice fails, the subscription goes past due and the
 * server is suspended and enters the unpaid grace period like any other
 * failed payment. A downgrade becomes a credit on that next invoice.
 */
export const PLAN_CHANGE_PRORATION = "prorate" as const;

/**
 * How long a plan change sent to Polar by the app counts as in flight:
 * from the Polar call until `changeServerPlan` has saved the new `planId`.
 */
const PLAN_CHANGE_IN_FLIGHT_MS = 5 * 60_000;

/** Activity type of a subscription product that is not the server's plan. */
const PRODUCT_MISMATCH_ACTIVITY = "billing.product_mismatch";

/** Lapse reason of a plan subscription moved to a product that does not pay for the plan. */
const PRODUCT_MISMATCH_REASON =
	"the subscription was moved to a product that does not cover this server's plan";

/** Lapse reason of an add-on subscription moved off the add-on product. */
const ADDON_SWAP_REASON = "its subscription was moved to another product";

export interface BillingServiceOptions {
	/** #211: tells the operators about a payment no server takes. */
	alert?: RejectedPaymentDeps["alert"];
	/** Issue #116: whether a paid server's monthly host renews (never throws). */
	hostRenews?: (server: GameServerDoc, renews: boolean) => Promise<void>;
	mode: BillingMode;
	/**
	 * v4 F10: a trial upgrade checkout was paid: end the trial and move the
	 * server to `planId` (wired to the plan-change service).
	 */
	onTrialUpgradePaid?: (serverId: string, planId: string) => Promise<void>;
	/** Issue #115: a paid server's host once its payment cleared. */
	placeHost?: FirstPaymentDeps["placeHost"];
	polar: PolarClient | null;
	products: Record<string, string>;
	queue: JobQueue;
	store: ServerStore;
	successUrl: string;
	/** The account "unpaid" flag (`account-unpaid.ts`); Mongo by default. */
	unpaidInvoices?: UnpaidInvoicePort;
}

export interface CheckoutUser {
	email: string;
	id: string;
	name?: string | null;
}

type MetadataValue = string | number | boolean | Date | null | undefined;

/** Checkout metadata marking the Static IP add-on (v5 B2). */
export const STATIC_IP_METADATA = { addon: STATIC_IP_ADDON.id } as const;

function metadataServerId(
	metadata: Record<string, MetadataValue> | null | undefined
): string | null {
	const value = metadata?.serverId;
	return typeof value === "string" && value.length > 0 ? value : null;
}

/** Whether webhook metadata carries the Static IP add-on marker of its checkout. */
function metadataIsAddon(
	...sources: (Record<string, MetadataValue> | null | undefined)[]
): boolean {
	return sources.some((metadata) => metadata?.addon === STATIC_IP_ADDON.id);
}

/** Mongo filter / update on a record path an add-on handler names. */
function byPath(path: string, value: unknown): Record<string, unknown> {
	return { [path]: value };
}

/** Polar checkout, subscription lifecycle webhooks and cancellation. */
export class BillingService {
	readonly mode: BillingMode;
	private readonly options: BillingServiceOptions;
	/**
	 * Plan changes this process has sent to Polar (subscription id -> target
	 * product). Polar can deliver `subscription.updated` before
	 * `changeServerPlan` has saved the new `planId`; without this marker the
	 * app's own change would look like one made in the customer portal.
	 * In memory on purpose: the API is one process (like the tunnel hub),
	 * and an entry is only needed for the seconds until the plan is saved.
	 */
	private readonly inFlightPlanChanges = new Map<
		string,
		{ expiresAt: number; productId: string }
	>();

	constructor(options: BillingServiceOptions) {
		this.mode = options.mode;
		this.options = options;
	}

	/** v4 F10: wire the trial upgrade handler (set once the services exist). */
	setTrialUpgradeHandler(
		handler: (serverId: string, planId: string) => Promise<void>
	): void {
		this.options.onTrialUpgradePaid = handler;
	}

	get enabled(): boolean {
		return this.mode !== "disabled";
	}

	get polar(): PolarClient | null {
		return this.options.polar;
	}

	/** The account "unpaid" flag and the Polar client it checks against. */
	get unpaid(): AccountUnpaidDeps {
		return {
			invoices: this.options.unpaidInvoices ?? mongoUnpaidInvoices,
			polar: this.options.polar,
		};
	}

	/**
	 * Polar product of a plan in a location. Usage billing sells every plan
	 * through the one metered product of the account's subscription (money
	 * review #4), whose meters price every open zone; without it, the plan's
	 * own product per price zone (`planProductSlug`).
	 */
	productIdForPlan(planId: string, location: LocationId): string | null {
		if (!getPlan(planId)) {
			return null;
		}
		const usage = this.usageProductId();
		return (
			usage ?? planProductId(this.options.products, this.mode, planId, location)
		);
	}

	/** Polar product of a server: a Value server's Value product (issue #99), else its plan's. */
	productIdForServer(
		server: Pick<GameServerDoc, "capacityTier" | "location" | "planId">
	): string | null {
		return server.capacityTier === "value"
			? valueProductId(this.options.products, this.mode, server.planId)
			: this.productIdForPlan(server.planId, server.location);
	}

	/** A server someone pays for again: its monthly host renews with it. */
	async renewHost(server: GameServerDoc): Promise<void> {
		await this.options.hostRenews?.(server, true);
	}

	/** Usage billing: `POLAR_PRODUCTS["usage"]`; null in other modes or unset. */
	usageProductId(): string | null {
		return this.mode === "usage"
			? (this.options.products[USAGE_PRODUCT_SLUG] ?? null)
			: null;
	}

	/**
	 * Usage billing: bind a new server to its account's usage subscription
	 * and queue it (true), or false when it needs its own checkout.
	 */
	joinUsageAccount(server: GameServerDoc): Promise<boolean> {
		return joinUsageAccount(
			{
				invoices: this.unpaid.invoices,
				polar: this.options.polar,
				queue: this.options.queue,
				store: this.options.store,
				usageProductId: this.usageProductId(),
			},
			server
		);
	}

	/** Polar product of an add-on (`POLAR_PRODUCTS[<polarSlug>]`). */
	addonProductId(addonId: string): string | null {
		const handler = addonHandler(addonId);
		// Add-ons without subscription billing (extra storage) have no product.
		return handler?.subscription
			? (this.options.products[handler.addon.polarSlug] ?? null)
			: null;
	}

	/**
	 * Revoke an add-on's own subscription (turning the add-on off,
	 * deleting the server). Never throws.
	 */
	async cancelAddon(
		handler: AddonHandler,
		server: Pick<GameServerDoc, "_id" | "billing">
	): Promise<void> {
		const { subscription } = handler;
		const subscriptionId = subscription?.read(server).subscriptionId;
		const { polar } = this.options;
		if (!(subscription && subscriptionId && polar)) {
			return;
		}
		try {
			await polar.subscriptions.revoke({ id: subscriptionId });
			await GameServer.updateOne(
				{ _id: server._id },
				{ $set: byPath(subscription.paths.subscriptionId, null) }
			).exec();
			await logActivity({
				message: subscription.activity.canceled,
				metadata: { subscriptionId },
				serverId: server._id.toString(),
				type: "billing.revoked",
			});
		} catch (error) {
			const serverId = server._id.toString();
			const what = `${subscription.logName} subscription revoke failed`;
			await revokeLater(what, { error, serverId, subscriptionId });
		}
	}

	/**
	 * v5 B2: revoke the Static IP add-on's subscription (turning the
	 * add-on off, deleting the server). Never throws.
	 */
	cancelStaticIp(
		server: Pick<GameServerDoc, "_id" | "billing">
	): Promise<void> {
		return this.cancelAddon(staticIpHandler, server);
	}

	/**
	 * Create a Polar checkout for a pending server. Refused (402) while the
	 * account has an unpaid invoice, even with no server left.
	 */
	async createCheckout(
		server: Pick<GameServerDoc, "_id" | "location" | "planId" | "slug"> &
			Partial<Pick<GameServerDoc, "partner">>,
		user: CheckoutUser
	): Promise<{ id: string; url: string }> {
		const { polar } = this.options;
		if (!polar) {
			throw serviceUnavailable(
				"Billing is not configured",
				"billing_not_configured"
			);
		}
		await assertAccountSettled(this.unpaid, user.id);
		const productId = this.productIdForServer(server);
		if (!productId) {
			throw serviceUnavailable(
				`No Polar product is configured for plan "${server.planId}" in ${server.location} (POLAR_PRODUCTS)`,
				"billing_not_configured"
			);
		}
		const serverId = server._id.toString();
		try {
			const checkout = await polar.checkouts.create({
				...(partnerCheckout(server, serverId) ?? {
					...(await checkoutCustomer(user)),
					successUrl: withServerId(this.options.successUrl, serverId),
				}),
				metadata: { planId: server.planId, serverId, slug: server.slug },
				products: [productId],
			});
			return { id: checkout.id, url: checkout.url };
		} catch (error) {
			log.error("checkout creation failed", {
				error: errorMessage(error),
				serverId,
			});
			throw new ApiHttpError(
				502,
				"checkout_failed",
				"Could not create the checkout. Please try again."
			);
		}
	}

	/**
	 * Whether billing allows the server to run right now (the gate of every
	 * wake, see `billingAllowsRun`).
	 */
	canRun(
		server: Pick<GameServerDoc, "billing" | "status" | "suspendedAt">,
		now = new Date()
	): boolean {
		return billingAllowsRun(this.mode, server, now);
	}

	/**
	 * Move the server's Polar subscription to the target plan's product
	 * (F6), the prorated difference on the next invoice
	 * (`PLAN_CHANGE_PRORATION`). No-op outside subscription billing; refused
	 * for a server nobody pays for (`assertPlanChangePaid`).
	 * Throws 503 without a product mapping and 502 `billing_failed` when
	 * Polar rejects the change (nothing is changed then).
	 */
	async changePlan(
		server: GameServerDoc,
		target: Plan
	): Promise<{ updated: boolean }> {
		assertPlanChangePaid(server, this.mode);
		if (
			this.mode !== "subscription" ||
			server.billing?.mode !== "subscription"
		) {
			return { updated: false };
		}
		const { polar } = this.options;
		const productId = this.productIdForPlan(target.id, server.location);
		if (!(polar && productId)) {
			throw serviceUnavailable(
				`No Polar product is configured for plan "${target.id}" in ${server.location} (POLAR_PRODUCTS)`,
				"billing_not_configured"
			);
		}
		const subscriptionId = changeableSubscription(server.billing);
		this.noteInFlightPlanChange(subscriptionId, productId);
		try {
			await polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: {
					productId,
					prorationBehavior: PLAN_CHANGE_PRORATION,
				},
			});
		} catch (error) {
			this.inFlightPlanChanges.delete(subscriptionId);
			log.error("subscription plan change failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
			throw new ApiHttpError(
				502,
				"billing_failed",
				"The subscription could not be changed. Nothing was changed; please try again."
			);
		}
		return { updated: true };
	}

	/**
	 * Checkout for a server still waiting for its first payment (F7c), or
	 * suspended without a live plan subscription (`releaseEndedPlan`): reuse
	 * the recorded Polar checkout while it is open, otherwise create (and
	 * record) a new one.
	 */
	async reopenCheckout(
		server: GameServerDoc,
		user: CheckoutUser
	): Promise<{ id: string; url: string }> {
		const { polar } = this.options;
		if (!(this.enabled && polar)) {
			throw conflict("Billing is disabled", "billing_disabled");
		}
		await releaseEndedPlan(polar, server, () =>
			recoverPaidServer(this, server)
		);
		// Also before reusing an open checkout (`createCheckout` checks too).
		await assertAccountSettled(this.unpaid, user.id);
		const checkoutId = server.billing?.checkoutId;
		if (checkoutId) {
			try {
				const existing = await polar.checkouts.get({ id: checkoutId });
				const open =
					existing.status === "open" &&
					new Date(existing.expiresAt).getTime() > Date.now() + 60_000;
				if (open) {
					return { id: existing.id, url: existing.url };
				}
				if (
					existing.status === "confirmed" ||
					existing.status === "succeeded"
				) {
					throw conflict(
						"The payment is being processed; the server starts as soon as Polar confirms it",
						"payment_processing"
					);
				}
			} catch (error) {
				if (error instanceof ApiHttpError) {
					throw error;
				}
				assertCheckoutReplaceable(server, checkoutId, error);
			}
		}
		const checkout = await this.createCheckout(server, user);
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { "billing.checkoutId": checkout.id } }
		).exec();
		return checkout;
	}

	/**
	 * End the server's subscription on delete. Never throws. Subscription
	 * billing revokes it at once, or ends it at the period end while a plan
	 * change waits for its invoice (#218); usage billing (money review #4) keeps it
	 * for the account's other servers, or ends it at the period end so the
	 * final usage is still invoiced.
	 */
	async cancel(server: GameServerDoc): Promise<void> {
		// Add-on subscriptions first (v5 B2), then the plan's.
		for (const handler of ADDON_HANDLERS) {
			await this.cancelAddon(handler, server);
		}
		const subscriptionId = server.billing?.subscriptionId;
		const { polar } = this.options;
		if (!(subscriptionId && polar)) {
			return;
		}
		if (server.billing.mode === "usage") {
			await endUsageSubscription(polar, server);
			return;
		}
		await endPlanSubscription(polar, server);
	}

	/** Mark a server paid; queue the first deploy (idempotent) or lift a suspension. */
	async markPaid(input: PaymentEvent): Promise<void> {
		// An add-on's own product (v5 B2) binds to that add-on.
		for (const handler of ADDON_HANDLERS) {
			const addonProduct = this.addonProductId(handler.addon.id);
			if (addonProduct && input.productId === addonProduct) {
				// A plan's subscription moved to the add-on product (customer
				// portal) never binds as the add-on: it is a product mismatch of
				// the plan, handled in `markPlanPaid`.
				const planServer = input.subscriptionId
					? await boundServer(input.subscriptionId)
					: null;
				if (!planServer) {
					await this.markAddonPaid(handler, input);
					return;
				}
				await this.markPlanPaid(input);
				return;
			}
		}
		if (input.productId && (await this.lapseSwappedAddon(input))) {
			return;
		}
		await this.markPlanPaid(input);
	}

	/**
	 * An add-on subscription that carries another product (moved in the
	 * customer portal) no longer pays for the Static IP and never binds as a
	 * plan: the add-on lapses, unless Polar says the subscription is back on
	 * the add-on product (a late event). Returns whether the event belongs
	 * to an add-on subscription.
	 */
	private async lapseSwappedAddon(input: PaymentEvent): Promise<boolean> {
		const subscriptionId = input.subscriptionId ?? null;
		let anyAddonProduct = false;
		for (const handler of ADDON_HANDLERS) {
			const { subscription } = handler;
			const addonProduct = this.addonProductId(handler.addon.id);
			// Add-ons without subscription billing (extra storage) have no product.
			if (!(subscription && addonProduct)) {
				continue;
			}
			anyAddonProduct = true;
			const addonServer = subscriptionId
				? await GameServer.findOne(
						byPath(subscription.paths.subscriptionId, subscriptionId)
					).exec()
				: null;
			if (addonServer) {
				const live = await this.liveProductId(addonServer, subscriptionId);
				if (live !== addonProduct) {
					await this.lapseAddon(handler, subscriptionId, ADDON_SWAP_REASON);
				}
				return true;
			}
		}
		if (!anyAddonProduct) {
			return false;
		}
		if (input.addon) {
			// Already lapsed (a repeated webhook): still not a plan payment.
			log.warn("add-on subscription with a plan product ignored", {
				productId: input.productId,
				serverId: input.serverId,
				subscriptionId: input.subscriptionId,
			});
			return true;
		}
		return false;
	}

	/** The plan's own subscription was paid (`markPaid`). */
	private async markPlanPaid(input: PaymentEvent): Promise<void> {
		const server = await this.findServer(
			input.serverId,
			input.subscriptionId ?? null
		);
		if (!server) {
			log.warn("payment for unknown server", {
				serverId: input.serverId,
				subscriptionId: input.subscriptionId,
			});
			return;
		}
		if (!(await this.paymentBinds(server, input))) {
			await handleRejectedPayment(this.options, server, input);
			return;
		}
		if (server.status === "deleted" || server.status === "deleting") {
			// Money review #4: a usage subscription the deleted server was
			// bound to ends at the period end (its final usage is invoiced),
			// like one whose plan change waits for its invoice (#218); only a
			// checkout paid after the delete is an orphan.
			const boundBefore =
				(server.billing?.mode === "usage" ||
					planDifferenceWaits(server.billing)) &&
				Boolean(input.subscriptionId) &&
				server.billing.subscriptionId === input.subscriptionId;
			if (!boundBefore) {
				await this.revokeOrphan(server, input.subscriptionId ?? null);
			}
			return;
		}
		if (!(await bindPayment(this.options.polar, server, input))) {
			return;
		}
		if (await this.completeTrialUpgrade(server, input)) {
			return;
		}
		// First payment: queued with its paid host (#115), deployed once.
		if (await queueFirstDeploy(this.options, server, input)) {
			return;
		}
		const suspended = await serversSharing(server, input.subscriptionId);
		const toLift = suspended.filter((each) => each.suspendedAt);
		if (toLift.length === 0) {
			return;
		}
		// Webhooks may arrive late or out of order (retries); only lift a
		// suspension when Polar says the subscription is active right now.
		if (!(await this.subscriptionIsLive(server, input.subscriptionId))) {
			return;
		}
		// #241: active, but an invoice Polar voided is still open.
		if (await owesUsageInvoice(this.unpaid, server, input.subscriptionId)) {
			return;
		}
		for (const each of toLift) {
			await liftSuspension(this.options, each);
		}
	}

	/**
	 * v4 F10: the paid checkout of a trial upgrade ends the trial and applies
	 * the plan. Returns whether the payment was such an upgrade.
	 */
	private async completeTrialUpgrade(
		server: GameServerDoc,
		input: PaymentEvent
	): Promise<boolean> {
		const planId = trialUpgradePlan(server, input.checkoutId);
		// Subscription billing needs the new subscription; usage billing only
		// the Polar customer the usage is reported against.
		const paid =
			this.mode === "usage"
				? Boolean(input.customerId ?? server.billing?.polarCustomerId)
				: Boolean(input.subscriptionId);
		if (!(planId && paid)) {
			return false;
		}
		await this.options.onTrialUpgradePaid?.(server._id.toString(), planId);
		return true;
	}

	/**
	 * An add-on's own product was paid (v5 B2 Static IP). Binds the add-on
	 * subscription (owner and checkout must match), turns the add-on on and
	 * lets its handler apply it (Static IP: the network redeploy that
	 * creates the Floating IP). Idempotent.
	 */
	private async markAddonPaid(
		handler: AddonHandler,
		input: PaymentEvent
	): Promise<void> {
		const { subscription } = handler;
		if (!subscription) {
			return;
		}
		const { logName, paths } = subscription;
		const bound = input.subscriptionId
			? await GameServer.findOne(
					byPath(paths.subscriptionId, input.subscriptionId)
				).exec()
			: null;
		const server =
			bound ??
			(input.serverId
				? await this.options.store.findById(input.serverId)
				: null);
		if (!server) {
			log.warn(`${logName} payment for unknown server`, {
				serverId: input.serverId,
				subscriptionId: input.subscriptionId,
			});
			return;
		}
		const serverId = server._id.toString();
		const recorded = subscription.read(server);
		const recordedSub = recorded.subscriptionId;
		const recordedCheckout = recorded.checkoutId;
		const mismatch =
			input.externalCustomerId !== server.userId.toString() ||
			(recordedSub &&
				input.subscriptionId &&
				recordedSub !== input.subscriptionId) ||
			(recordedCheckout &&
				input.checkoutId &&
				recordedCheckout !== input.checkoutId);
		if (mismatch) {
			log.warn(`${logName} payment does not match server`, {
				checkoutId: input.checkoutId,
				serverId,
				subscriptionId: input.subscriptionId,
			});
			return;
		}
		if (
			server.status === "deleted" ||
			server.status === "deleting" ||
			server.trial?.active
		) {
			await this.revokeOrphan(server, input.subscriptionId ?? null);
			return;
		}
		const alreadyOn =
			recorded.onStored && recordedSub === (input.subscriptionId ?? null);
		const updated = await this.options.store.update(serverId, {
			$set: {
				[paths.checkoutId]: null,
				[paths.requested]: false,
				...(input.subscriptionId
					? byPath(paths.subscriptionId, input.subscriptionId)
					: {}),
				[paths.on]: true,
			},
		});
		if (alreadyOn || !updated) {
			return;
		}
		await subscription.onPaid(
			{ queue: this.options.queue, store: this.options.store },
			updated,
			input.subscriptionId ?? null
		);
	}

	/**
	 * An add-on subscription lapsed (v5 B2): turn the add-on off and let
	 * its handler apply it (Static IP, with auto-wake: a running server
	 * restarts once to release the Floating IP, which is no longer paid).
	 * Returns false when `subscriptionId` is not this add-on's.
	 */
	private async lapseAddon(
		handler: AddonHandler,
		subscriptionId: string | null,
		reason: string
	): Promise<boolean> {
		const { subscription } = handler;
		if (!(subscriptionId && subscription)) {
			return false;
		}
		const { offExtra, paths } = subscription;
		const server = await GameServer.findOne(
			byPath(paths.subscriptionId, subscriptionId)
		).exec();
		if (!server) {
			return false;
		}
		const serverId = server._id.toString();
		const updated = await this.options.store.update(serverId, {
			$set: {
				...offExtra,
				[paths.subscriptionId]: null,
				[paths.on]: false,
			},
		});
		await subscription.onLapsed(
			{ queue: this.options.queue, store: this.options.store },
			updated,
			serverId,
			reason,
			subscriptionId
		);
		return true;
	}

	/** Subscription lapsed (revoked / past due): suspend and hibernate. */
	async suspend(
		serverIdHint: string | null,
		subscriptionId: string | null,
		reason: string,
		/** The lapse is a failed payment (past due / unpaid), notified as such (v3 F1). */
		paymentFailed = false
	): Promise<void> {
		// An add-on's own subscription only ends that add-on (v5 B2).
		for (const handler of ADDON_HANDLERS) {
			if (await this.lapseAddon(handler, subscriptionId, reason)) {
				return;
			}
		}
		await this.suspendPlanServer(
			serverIdHint,
			subscriptionId,
			reason,
			paymentFailed
		);
	}

	/** `suspend` for the plan's own subscription (no add-on lookup). */
	private async suspendPlanServer(
		serverIdHint: string | null,
		subscriptionId: string | null,
		reason: string,
		paymentFailed = false
	): Promise<void> {
		const server = await this.findServer(serverIdHint, subscriptionId);
		if (server && server.billing?.subscriptionId !== subscriptionId) {
			// Only the subscription recorded for this server may suspend it.
			log.warn("lapse event does not match the server's subscription", {
				serverId: server._id.toString(),
				subscriptionId,
			});
			return;
		}
		if (!server) {
			return;
		}
		// Security review: a failed payment (plan or usage) flags the account
		// itself, so deleting the suspended servers does not clear it.
		if (paymentFailed && subscriptionId) {
			await flagFailedPayment(this.unpaid, server, subscriptionId, reason);
		}
		// Money review #4: a lapsed usage subscription suspends every server
		// of the account bound to it.
		const lapse = { paymentFailed, reason, subscriptionId };
		for (const each of await serversSharing(server, subscriptionId)) {
			await suspendServer(this.options, each, lapse);
		}
	}

	/** Better Auth Polar `webhooks` plugin handlers. */
	webhookHandlers(): PolarWebhookHandlers {
		return withAccountBillingEvents({
			onOrderPaid: async (payload) => {
				const order = payload.data;
				// Clears the account's unpaid flag, which `markPaid` reads (#241).
				await settlePaidOrder(this.unpaid, order);
				await this.markPaid({
					addon: metadataIsAddon(order.metadata, order.subscription?.metadata),
					checkoutId: order.checkoutId,
					currentPeriodEnd: order.subscription?.currentPeriodEnd ?? null,
					customerId: order.customerId,
					externalCustomerId: order.customer?.externalId ?? null,
					productId: order.productId,
					serverId:
						metadataServerId(order.metadata) ??
						metadataServerId(order.subscription?.metadata),
					subscriptionId: order.subscriptionId,
				});
			},
			onOrderRefunded: (payload) =>
				endRefundedPlan(
					{
						polar: this.options.polar,
						suspend: (...lapse) => this.suspend(...lapse),
					},
					payload.data
				),
			// Money review #4: a usage invoice Polar gave up on suspends the
			// account's usage servers like a failed subscription payment.
			onOrderUpdated: async (payload) => {
				const order = payload.data;
				if (!(failedUsageOrder(order, this.mode) && order.subscriptionId)) {
					return;
				}
				// Security review: and flags the account until it is paid.
				const owner = await boundServer(order.subscriptionId);
				const userId = owner?.userId.toString() ?? order.customer?.externalId;
				if (userId && order.id) {
					await flagUnpaidOrder(this.unpaid.invoices, {
						orderId: order.id,
						reason: "usage invoice not paid",
						subscriptionId: order.subscriptionId,
						userId,
					});
				}
				await this.suspend(
					metadataServerId(order.subscription?.metadata),
					order.subscriptionId,
					"usage invoice not paid",
					true
				);
			},
			onSubscriptionActive: async (payload) => {
				const sub = payload.data;
				await this.markPaid({
					addon: metadataIsAddon(sub.metadata),
					checkoutId: sub.checkoutId,
					currentPeriodEnd: sub.currentPeriodEnd,
					customerId: sub.customerId,
					externalCustomerId: sub.customer?.externalId ?? null,
					productId: sub.productId,
					serverId: metadataServerId(sub.metadata),
					subscriptionId: sub.id,
				});
				await recordEnding(sub);
				await settleRecoveredSubscription(this.unpaid, sub.id);
			},
			onSubscriptionCanceled: async (payload) => {
				const sub = payload.data;
				const server = await boundServer(sub.id);
				if (!server) {
					return;
				}
				// Every server bound to it (money review #4: shared in usage billing).
				await recordEnding(sub, {
					"billing.currentPeriodEnd": sub.currentPeriodEnd,
				});
				if (sub.cancelAtPeriodEnd) {
					await this.options.hostRenews?.(server, false);
				}
				await logActivity({
					message: sub.cancelAtPeriodEnd
						? `Subscription canceled; the server stays online until ${sub.currentPeriodEnd.toISOString()}`
						: "Subscription canceled",
					metadata: { subscriptionId: sub.id },
					serverId: server._id.toString(),
					type: "billing.canceled",
				});
			},
			onSubscriptionRevoked: async (payload) => {
				const sub = payload.data;
				await this.suspend(
					metadataServerId(sub.metadata),
					sub.id,
					"subscription ended"
				);
			},
			onSubscriptionUncanceled: async (payload) => {
				const sub = payload.data;
				const server = await boundServer(sub.id);
				if (server) {
					await recordEnding(sub);
					await this.options.hostRenews?.(server, true);
					await logActivity({
						message: "Subscription renewed",
						serverId: server._id.toString(),
						type: "billing.uncanceled",
					});
				}
			},
			onSubscriptionUpdated: async (payload) => {
				const sub = payload.data;
				const serverId = metadataServerId(sub.metadata);
				if (LAPSED_STATUSES.has(sub.status)) {
					if (await lapseIsStale(this.options.polar, sub.id)) {
						return;
					}
					await this.suspend(
						serverId,
						sub.id,
						`subscription ${sub.status.replace("_", " ")}`,
						PAYMENT_FAILED_STATUSES.has(sub.status)
					);
					return;
				}
				if (sub.status === "active") {
					await this.markPaid({
						addon: metadataIsAddon(sub.metadata),
						checkoutId: sub.checkoutId,
						currentPeriodEnd: sub.currentPeriodEnd,
						customerId: sub.customerId,
						externalCustomerId: sub.customer?.externalId ?? null,
						productId: sub.productId,
						serverId,
						subscriptionId: sub.id,
					});
					await recordEnding(sub);
					// Active again = its open orders are paid (Polar re-checked).
					await settleRecoveredSubscription(this.unpaid, sub.id);
				}
			},
		});
	}

	/** Remember that the app itself is moving `subscriptionId` to `productId`. */
	private noteInFlightPlanChange(
		subscriptionId: string,
		productId: string
	): void {
		const now = Date.now();
		for (const [id, change] of this.inFlightPlanChanges) {
			if (change.expiresAt <= now) {
				this.inFlightPlanChanges.delete(id);
			}
		}
		this.inFlightPlanChanges.set(subscriptionId, {
			expiresAt: now + PLAN_CHANGE_IN_FLIGHT_MS,
			productId,
		});
	}

	/**
	 * Products the server's subscription may carry: the plan's, the pending
	 * plan's (F6), the target of a trial upgrade (v4 F10) and the target of
	 * a plan change the app has just sent to Polar.
	 */
	private expectedProducts(server: GameServerDoc): string[] {
		const plans = [server.planId, server.pendingPlanId, ...trialPlans(server)];
		const expected = plans
			.map((planId) =>
				planId ? this.productIdForPlan(planId, server.location) : null
			)
			.concat(this.productIdForServer(server))
			.filter((id): id is string => Boolean(id));
		// Money review #4: usage servers paid before the account product keep
		// their plan's own product until that subscription ends.
		const ownPlanProduct =
			this.options.products[getPlan(server.planId)?.polarSlug ?? ""];
		if (this.mode === "usage" && ownPlanProduct) {
			expected.push(ownPlanProduct);
		}
		const recordedSub = server.billing?.subscriptionId ?? null;
		const inFlight = recordedSub
			? this.inFlightPlanChanges.get(recordedSub)
			: undefined;
		if (inFlight && inFlight.expiresAt > Date.now()) {
			expected.push(inFlight.productId);
		}
		return expected;
	}

	/**
	 * Whether `productId` pays for the server's plan: one of the expected
	 * products, or the product of a plan that costs at least as much (an
	 * upgrade made in the customer portal). Anything else, including the
	 * Static IP product and unknown products, does not.
	 */
	private productCoversPlan(server: GameServerDoc, productId: string): boolean {
		return (
			this.expectedProducts(server).includes(productId) ||
			productPaysForPlan(this.options.products, this.mode, productId, server)
		);
	}

	/**
	 * Whether a plan payment event may change this server: `verifyBinding`
	 * accepts it, or its only fault is the product and `resolveProductMismatch`
	 * lets it continue.
	 */
	private async paymentBinds(
		server: GameServerDoc,
		ev: PaymentEvent
	): Promise<boolean> {
		const verdict = verifyBinding(server, ev, this.expectedProducts(server));
		if (verdict === "product_mismatch") {
			return await this.resolveProductMismatch(server, ev);
		}
		return verdict === "ok";
	}

	/**
	 * The server's own subscription carries a product that is not its
	 * plan's: a plan change made in the Polar customer portal instead of the
	 * app. The decision uses the product Polar reports right now (webhooks
	 * arrive late and out of order) and the server as stored after that
	 * lookup (the app's own plan change may have been saved meanwhile).
	 * A product that still pays for the plan (a portal upgrade) keeps the
	 * server on its plan and is noted once in the activity feed; any other
	 * product (a portal downgrade, the add-on product) is a lapse: the
	 * server is suspended through the normal path until the subscription
	 * pays for the plan again. No VM is resized here. Returns whether the
	 * event may continue as a normal payment.
	 */
	private async resolveProductMismatch(
		server: GameServerDoc,
		ev: PaymentEvent
	): Promise<boolean> {
		const serverId = server._id.toString();
		const subscriptionId = ev.subscriptionId ?? null;
		const liveProductId =
			(await this.liveProductId(server, subscriptionId)) ??
			ev.productId ??
			null;
		const fresh = (await this.options.store.findById(serverId)) ?? server;
		const expectedNow =
			liveProductId !== null &&
			this.expectedProducts(fresh).includes(liveProductId);
		if (expectedNow) {
			if (liveProductId === ev.productId) {
				// The app's own plan change was saved while this event was handled.
				return true;
			}
			log.info("ignoring stale billing event with an old product", {
				productId: ev.productId,
				serverId,
				subscriptionId,
			});
			return false;
		}
		if (liveProductId && this.productCoversPlan(fresh, liveProductId)) {
			await this.noteCoveredMismatch(fresh, liveProductId, subscriptionId);
			return true;
		}
		log.warn("subscription product does not pay for the server's plan", {
			liveProductId,
			planId: fresh.planId,
			productId: ev.productId,
			serverId,
			subscriptionId,
		});
		// Servers bound as their own add-on before this check existed.
		for (const handler of ADDON_HANDLERS) {
			await this.lapseAddon(handler, subscriptionId, PRODUCT_MISMATCH_REASON);
		}
		await this.suspendPlanServer(
			serverId,
			subscriptionId,
			PRODUCT_MISMATCH_REASON
		);
		return false;
	}

	/** One activity entry per product for a portal upgrade the app did not apply. */
	private async noteCoveredMismatch(
		server: GameServerDoc,
		productId: string,
		subscriptionId: string | null
	): Promise<void> {
		const noted = await ActivityLog.exists({
			"metadata.productId": productId,
			serverId: server._id,
			type: PRODUCT_MISMATCH_ACTIVITY,
		}).exec();
		if (noted) {
			return;
		}
		await logActivity({
			message: `The subscription was moved to another product outside the app; the server stays on the ${getPlan(server.planId)?.name ?? server.planId} plan. Change the plan from the server settings to resize it.`,
			metadata: { planId: server.planId, productId, subscriptionId },
			serverId: server._id.toString(),
			type: PRODUCT_MISMATCH_ACTIVITY,
		});
		await notePlanDifference(server);
	}

	/**
	 * The product the subscription carries at Polar right now; null without
	 * a Polar client. A failed lookup throws, so Polar retries the webhook
	 * instead of a guess suspending or keeping the server.
	 */
	private async liveProductId(
		server: GameServerDoc,
		subscriptionId: string | null
	): Promise<string | null> {
		const { polar } = this.options;
		if (!(polar && subscriptionId)) {
			return null;
		}
		try {
			const live = await polar.subscriptions.get({ id: subscriptionId });
			return live.productId ?? null;
		} catch (error) {
			log.error("subscription lookup failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
			throw error;
		}
	}

	/**
	 * Re-fetch the subscription from Polar; true only when it is currently
	 * active and on a product that pays for the server's plan.
	 */
	private async subscriptionIsLive(
		server: GameServerDoc,
		eventSubscriptionId: string | null | undefined
	): Promise<boolean> {
		const subscriptionId =
			eventSubscriptionId ?? server.billing?.subscriptionId ?? null;
		const { polar } = this.options;
		if (!(polar && subscriptionId)) {
			return false;
		}
		try {
			const live = await polar.subscriptions.get({ id: subscriptionId });
			const paysForPlan =
				!live.productId || this.productCoversPlan(server, live.productId);
			if (
				(live.status === "active" || live.status === "trialing") &&
				paysForPlan
			) {
				return true;
			}
			log.warn("ignoring stale payment event for suspended server", {
				productId: live.productId,
				serverId: server._id.toString(),
				status: live.status,
				subscriptionId,
			});
			return false;
		} catch (error) {
			// Fail closed and let Polar retry the webhook rather than wake an unpaid server.
			log.error("subscription lookup failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
			throw error;
		}
	}

	/** A paid checkout for a server deleted before payment: revoke the orphan subscription. */
	private async revokeOrphan(
		server: GameServerDoc,
		subscriptionId: string | null
	): Promise<void> {
		log.warn("payment for deleted server", {
			serverId: server._id.toString(),
			subscriptionId,
		});
		const { polar } = this.options;
		if (!(polar && subscriptionId)) {
			return;
		}
		try {
			await polar.subscriptions.revoke({ id: subscriptionId });
			await logActivity({
				message: "Subscription revoked: server was deleted before payment",
				metadata: { subscriptionId },
				serverId: server._id.toString(),
				type: "billing.revoked",
			});
		} catch (error) {
			// Duplicate webhooks revoke again; Polar answers 4xx (the retry
			// queue then finds it ended).
			const serverId = server._id.toString();
			const what = "orphan subscription revoke failed";
			await revokeLater(what, { error, serverId, subscriptionId });
		}
	}

	private async findServer(
		serverId: string | null,
		subscriptionId: string | null
	): Promise<GameServerDoc | null> {
		// A stored subscription binding always wins over the metadata hint.
		if (subscriptionId) {
			const bySubscription = await boundServer(subscriptionId);
			if (bySubscription) {
				return bySubscription;
			}
		}
		if (serverId) {
			return this.options.store.findById(serverId);
		}
		return null;
	}
}
