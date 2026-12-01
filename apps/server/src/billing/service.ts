import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	getPlan,
	PLAN_LIST,
	type Plan,
	STATIC_IP_ADDON,
} from "@alchemy/shared/plans";

import { ADDON_HANDLERS, type AddonHandler, addonHandler } from "../addons";
import { staticIpHandler } from "../addons/static-ip";
import type { BillingMode } from "../config";
import { ApiHttpError, conflict, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { JobQueue } from "../provisioner/queue";
import { logActivity } from "../services/activity";
import type { ServerStore } from "../services/server-store";
import { UNPAID_CLOCK_CLEARED, unpaidClockStart } from "./unpaid-grace";
import {
	boundServer,
	endUsageSubscription,
	failedUsageOrder,
	joinUsageAccount,
	liveBoundServers,
	USAGE_PRODUCT_SLUG,
} from "./usage-account";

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

/** How `verifyBinding` judged a payment event. */
type BindingVerdict = "ok" | "product_mismatch" | "rejected";

export interface BillingServiceOptions {
	mode: BillingMode;
	/**
	 * v4 F10: a trial upgrade checkout was paid: end the trial and move the
	 * server to `planId` (wired to the plan-change service).
	 */
	onTrialUpgradePaid?: (serverId: string, planId: string) => Promise<void>;
	polar: PolarClient | null;
	products: Record<string, string>;
	queue: JobQueue;
	store: ServerStore;
	successUrl: string;
}

export interface CheckoutUser {
	email: string;
	id: string;
	name?: string | null;
}

/** Fields of an order/subscription webhook used to bind a payment to a server. */
interface PaymentEvent {
	/** The checkout metadata marks the Static IP add-on (`STATIC_IP_METADATA`). */
	addon?: boolean;
	checkoutId?: string | null;
	currentPeriodEnd?: Date | null;
	customerId?: string | null;
	/** Polar customer `externalId` (our user id, set at checkout creation). */
	externalCustomerId?: string | null;
	productId?: string | null;
	serverId: string | null;
	subscriptionId?: string | null;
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

function withServerId(url: string, serverId: string): string {
	try {
		const parsed = new URL(url);
		parsed.searchParams.set("serverId", serverId);
		// Polar substitutes {CHECKOUT_ID}; URLSearchParams would encode the braces.
		return parsed.toString().replaceAll("%7BCHECKOUT_ID%7D", "{CHECKOUT_ID}");
	} catch {
		return `${url}${url.includes("?") ? "&" : "?"}serverId=${encodeURIComponent(serverId)}`;
	}
}

/**
 * v5 B2 (subscription billing): an add-on chosen at create has its own
 * checkout (the DTO's `staticIpPending`; PATCH { staticIp: true } returns
 * its URL). Noted in the activity feed once the plan is paid.
 */
async function logAddonsPending(server: GameServerDoc): Promise<void> {
	for (const handler of ADDON_HANDLERS) {
		const state = handler.subscription.read(server);
		if (!state.requested || state.onStored) {
			continue;
		}
		await logActivity({
			message: handler.subscription.activity.pending.message,
			serverId: server._id.toString(),
			type: handler.subscription.activity.pending.type,
		});
	}
}

/** Mongo filter / update on a record path an add-on handler names. */
function byPath(path: string, value: unknown): Record<string, unknown> {
	return { [path]: value };
}

/** The Polar ids and period end a paid event binds to its server record. */
function paymentBindingFields(input: PaymentEvent): Record<string, unknown> {
	const fields: [string, unknown][] = [
		["billing.subscriptionId", input.subscriptionId],
		["billing.polarCustomerId", input.customerId],
		["billing.checkoutId", input.checkoutId],
		["billing.currentPeriodEnd", input.currentPeriodEnd],
	];
	return Object.fromEntries(fields.filter(([, value]) => Boolean(value)));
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

	productIdForPlan(planId: string): string | null {
		const plan = getPlan(planId);
		if (!plan) {
			return null;
		}
		// Money review #4: usage billing sells every plan through the one
		// metered product of the account's subscription.
		const usage = this.usageProductId();
		return usage ?? this.options.products[plan.polarSlug] ?? null;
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
		return handler
			? (this.options.products[handler.addon.polarSlug] ?? null)
			: null;
	}

	/** v5 B2: Polar product of the Static IP add-on (`POLAR_PRODUCTS["static-ip"]`). */
	staticIpProductId(): string | null {
		return this.addonProductId(STATIC_IP_ADDON.id);
	}

	/**
	 * Subscription billing: a checkout for an add-on of a paid server. Its
	 * own subscription; once paid the webhook turns the add-on on and its
	 * handler applies it (v5 B2 Static IP: the network redeploy).
	 */
	async createAddonCheckout(
		handler: AddonHandler,
		server: Pick<GameServerDoc, "_id" | "slug">,
		user: CheckoutUser
	): Promise<{ id: string; url: string }> {
		const { polar } = this.options;
		const productId = this.addonProductId(handler.addon.id);
		if (!(polar && productId)) {
			throw serviceUnavailable(
				`No Polar product is configured for the ${handler.label} add-on (POLAR_PRODUCTS["${handler.addon.polarSlug}"])`,
				"billing_not_configured"
			);
		}
		const serverId = server._id.toString();
		try {
			const checkout = await polar.checkouts.create({
				customerEmail: user.email,
				externalCustomerId: user.id,
				metadata: { addon: handler.addon.id, serverId, slug: server.slug },
				products: [productId],
				successUrl: withServerId(this.options.successUrl, serverId),
				...(user.name ? { customerName: user.name } : {}),
			});
			await GameServer.updateOne(
				{ _id: server._id },
				{ $set: byPath(handler.subscription.paths.checkoutId, checkout.id) }
			).exec();
			return { id: checkout.id, url: checkout.url };
		} catch (error) {
			log.error(`${handler.subscription.logName} checkout creation failed`, {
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
	 * v5 B2 (subscription billing): a checkout for the Static IP add-on of
	 * a paid server. Its own subscription; once paid the webhook turns the
	 * add-on on (`staticIp`) and queues the network redeploy.
	 */
	createStaticIpCheckout(
		server: Pick<GameServerDoc, "_id" | "slug">,
		user: CheckoutUser
	): Promise<{ id: string; url: string }> {
		return this.createAddonCheckout(staticIpHandler, server, user);
	}

	/**
	 * Revoke an add-on's own subscription (turning the add-on off,
	 * deleting the server). Never throws.
	 */
	async cancelAddon(
		handler: AddonHandler,
		server: Pick<GameServerDoc, "_id" | "billing">
	): Promise<void> {
		const { subscriptionId } = handler.subscription.read(server);
		const { polar } = this.options;
		if (!(subscriptionId && polar)) {
			return;
		}
		try {
			await polar.subscriptions.revoke({ id: subscriptionId });
			await GameServer.updateOne(
				{ _id: server._id },
				{ $set: byPath(handler.subscription.paths.subscriptionId, null) }
			).exec();
			await logActivity({
				message: handler.subscription.activity.canceled,
				metadata: { subscriptionId },
				serverId: server._id.toString(),
				type: "billing.revoked",
			});
		} catch (error) {
			log.warn(`${handler.subscription.logName} subscription revoke failed`, {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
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

	/** Create a Polar checkout for a pending server. */
	async createCheckout(
		server: Pick<GameServerDoc, "_id" | "planId" | "slug">,
		user: CheckoutUser
	): Promise<{ id: string; url: string }> {
		const { polar } = this.options;
		if (!polar) {
			throw serviceUnavailable(
				"Billing is not configured",
				"billing_not_configured"
			);
		}
		const productId = this.productIdForPlan(server.planId);
		if (!productId) {
			throw serviceUnavailable(
				`No Polar product is configured for plan "${server.planId}" (POLAR_PRODUCTS)`,
				"billing_not_configured"
			);
		}
		const serverId = server._id.toString();
		try {
			const checkout = await polar.checkouts.create({
				customerEmail: user.email,
				externalCustomerId: user.id,
				metadata: { planId: server.planId, serverId, slug: server.slug },
				products: [productId],
				successUrl: withServerId(this.options.successUrl, serverId),
				...(user.name ? { customerName: user.name } : {}),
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
	 * Whether billing allows the server to run right now (wake-on-connect
	 * gate): never while suspended; subscription servers need a paid
	 * period that has not ended.
	 */
	canRun(
		server: Pick<GameServerDoc, "billing" | "status" | "suspendedAt">,
		now = new Date()
	): boolean {
		if (server.suspendedAt || server.status === "suspended") {
			return false;
		}
		if (server.status === "pending_payment") {
			return false;
		}
		if (
			this.mode !== "subscription" ||
			server.billing?.mode !== "subscription"
		) {
			return true;
		}
		const periodEnd = server.billing?.currentPeriodEnd;
		return Boolean(
			server.billing?.subscriptionId &&
				periodEnd &&
				new Date(periodEnd).getTime() > now.getTime()
		);
	}

	/**
	 * Move the server's Polar subscription to the target plan's product
	 * (F6), the prorated difference on the next invoice
	 * (`PLAN_CHANGE_PRORATION`). No-op outside subscription billing.
	 * Throws 503 without a product mapping and 502 `billing_failed` when
	 * Polar rejects the change (nothing is changed then).
	 */
	async changePlan(
		server: GameServerDoc,
		target: Plan
	): Promise<{ updated: boolean }> {
		if (
			this.mode !== "subscription" ||
			server.billing?.mode !== "subscription"
		) {
			return { updated: false };
		}
		const { polar } = this.options;
		const productId = this.options.products[target.polarSlug];
		if (!(polar && productId)) {
			throw serviceUnavailable(
				`No Polar product is configured for plan "${target.id}" (POLAR_PRODUCTS)`,
				"billing_not_configured"
			);
		}
		const { subscriptionId } = server.billing;
		if (!subscriptionId) {
			throw conflict(
				"This server has no active subscription to change",
				"invalid_state"
			);
		}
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
	 * Checkout for a server still waiting for its first payment (F7c):
	 * reuse the recorded Polar checkout while it is open, otherwise create
	 * (and record) a new one.
	 */
	async reopenCheckout(
		server: GameServerDoc,
		user: CheckoutUser
	): Promise<{ id: string; url: string }> {
		const { polar } = this.options;
		if (!(this.enabled && polar)) {
			throw conflict("Billing is disabled", "billing_disabled");
		}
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
				log.warn("checkout lookup failed; creating a new one", {
					checkoutId,
					error: errorMessage(error),
					serverId: server._id.toString(),
				});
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
	 * billing revokes it at once; usage billing (money review #4) keeps it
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
		try {
			await polar.subscriptions.revoke({ id: subscriptionId });
			await logActivity({
				message: "Subscription canceled",
				metadata: { subscriptionId },
				serverId: server._id.toString(),
				type: "billing.revoked",
			});
		} catch (error) {
			// Already revoked/canceled subscriptions return 4xx; the server is deleted either way.
			log.warn("subscription revoke failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
		}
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
					? await this.findBoundServer(input.subscriptionId)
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
			const addonProduct = this.addonProductId(handler.addon.id);
			if (!addonProduct) {
				continue;
			}
			anyAddonProduct = true;
			const addonServer = subscriptionId
				? await GameServer.findOne(
						byPath(handler.subscription.paths.subscriptionId, subscriptionId)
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
		const verdict = this.verifyBinding(server, input);
		if (verdict === "rejected") {
			return;
		}
		if (
			verdict === "product_mismatch" &&
			!(await this.resolveProductMismatch(server, input))
		) {
			return;
		}
		if (server.status === "deleted" || server.status === "deleting") {
			// Money review #4: a usage subscription the deleted server was
			// bound to ends at the period end (its final usage is invoiced);
			// only a checkout paid after the delete is an orphan.
			const boundBefore =
				server.billing?.mode === "usage" &&
				Boolean(input.subscriptionId) &&
				server.billing.subscriptionId === input.subscriptionId;
			if (!boundBefore) {
				await this.revokeOrphan(server, input.subscriptionId ?? null);
			}
			return;
		}
		const serverId = server._id.toString();
		const set = paymentBindingFields(input);
		if (Object.keys(set).length > 0) {
			await GameServer.updateOne({ _id: server._id }, { $set: set }).exec();
		}
		if (await this.completeTrialUpgrade(server, input)) {
			return;
		}
		// First payment: pending_payment -> queued (atomic, so duplicate webhooks deploy once).
		const queued = await this.options.store.update(
			serverId,
			{
				$set: {
					desiredState: "running",
					status: "queued",
					statusMessage: "Payment received, queued for provisioning",
				},
			},
			{ status: "pending_payment" }
		);
		if (queued) {
			await this.options.queue.enqueue(serverId, "deploy");
			await logActivity({
				message: "Payment received; server queued",
				metadata: { ...input },
				serverId,
				type: "billing.paid",
			});
			await logAddonsPending(server);
			return;
		}
		const suspended = await this.serversSharing(server, input.subscriptionId);
		const toLift = suspended.filter((each) => each.suspendedAt);
		if (toLift.length === 0) {
			return;
		}
		// Webhooks may arrive late or out of order (retries); only lift a
		// suspension when Polar says the subscription is active right now.
		if (!(await this.subscriptionIsLive(server, input.subscriptionId))) {
			return;
		}
		for (const each of toLift) {
			await this.liftSuspension(each);
		}
	}

	/**
	 * The servers a subscription event acts on: in usage billing every live
	 * server bound to the account's subscription (money review #4), else
	 * the server alone.
	 */
	private async serversSharing(
		server: GameServerDoc,
		subscriptionId: string | null | undefined
	): Promise<GameServerDoc[]> {
		if (server.billing?.mode !== "usage" || !subscriptionId) {
			return [server];
		}
		const bound = await liveBoundServers(subscriptionId);
		return bound.length > 0 ? bound : [server];
	}

	/** A payment unlocks a suspended server and stops its unpaid clock. */
	private async liftSuspension(server: GameServerDoc): Promise<void> {
		const serverId = server._id.toString();
		const lifted = await this.options.store.update(
			serverId,
			{
				$set: {
					desiredState: "running",
					statusMessage: "Payment received, waking up",
					suspendedAt: null,
					...(server.status === "suspended" ? { status: "hibernated" } : {}),
					...UNPAID_CLOCK_CLEARED,
				},
			},
			{ suspendedAt: { $ne: null } }
		);
		if (lifted) {
			await this.options.queue.enqueue(serverId, "wake");
			await logActivity({
				message: "Payment received; suspension lifted",
				serverId,
				type: "billing.reactivated",
			});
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
		const planId = server.trial?.active ? server.trial.upgradePlanId : null;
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
		const { logName, paths } = handler.subscription;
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
		const recorded = handler.subscription.read(server);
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
		await handler.subscription.onPaid(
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
		if (!subscriptionId) {
			return false;
		}
		const { offExtra, paths } = handler.subscription;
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
		await handler.subscription.onLapsed(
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
		// Money review #4: a lapsed usage subscription suspends every server
		// of the account bound to it.
		for (const each of await this.serversSharing(server, subscriptionId)) {
			await this.suspendServer(each, subscriptionId, reason, paymentFailed);
		}
	}

	/** Suspend and hibernate one server whose billing lapsed. */
	private async suspendServer(
		server: GameServerDoc,
		subscriptionId: string | null,
		reason: string,
		paymentFailed: boolean
	): Promise<void> {
		if (
			["deleted", "deleting", "suspended", "pending_payment"].includes(
				server.status
			) ||
			server.suspendedAt
		) {
			return;
		}
		const serverId = server._id.toString();
		const alreadyHibernated = server.status === "hibernated";
		const now = new Date();
		await this.options.store.update(serverId, {
			$set: {
				desiredState: "hibernated",
				statusMessage: `Suspended: ${reason}`,
				suspendedAt: now,
				...(alreadyHibernated ? { status: "suspended" } : {}),
				// Money review #2: deleted after the grace period unless paid.
				...unpaidClockStart(now),
			},
		});
		if (!alreadyHibernated) {
			await this.options.queue.cancelQueued(
				serverId,
				"Superseded by billing suspension"
			);
			await this.options.queue.enqueue(serverId, "hibernate");
		}
		await logActivity({
			message: `Server suspended: ${reason}`,
			metadata: { paymentFailed, subscriptionId },
			serverId,
			type: "billing.suspended",
		});
	}

	/** Better Auth Polar `webhooks` plugin handlers. */
	webhookHandlers(): PolarWebhookHandlers {
		return {
			onOrderPaid: async (payload) => {
				const order = payload.data;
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
			// Money review #4: a usage invoice Polar gave up on suspends the
			// account's usage servers like a failed subscription payment.
			onOrderUpdated: async (payload) => {
				const order = payload.data;
				if (!failedUsageOrder(order, this.mode)) {
					return;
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
			},
			onSubscriptionCanceled: async (payload) => {
				const sub = payload.data;
				const server = await this.findBoundServer(sub.id);
				if (!server) {
					return;
				}
				// Every server bound to it (money review #4: shared in usage billing).
				await GameServer.updateMany(
					{ "billing.subscriptionId": sub.id },
					{ $set: { "billing.currentPeriodEnd": sub.currentPeriodEnd } }
				).exec();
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
				const server = await this.findBoundServer(sub.id);
				if (server) {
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
				}
			},
		};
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
		const upgradePlanId = server.trial?.active
			? (server.trial.upgradePlanId ?? null)
			: null;
		const expected = [server.planId, server.pendingPlanId, upgradePlanId]
			.map((planId) => (planId ? this.productIdForPlan(planId) : null))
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
		if (this.expectedProducts(server).includes(productId)) {
			return true;
		}
		const serverPlan = getPlan(server.planId);
		const paidPlan = PLAN_LIST.find(
			(plan) => this.options.products[plan.polarSlug] === productId
		);
		return Boolean(
			serverPlan &&
				paidPlan &&
				paidPlan.priceMonthlyCents >= serverPlan.priceMonthlyCents
		);
	}

	/**
	 * Check that a payment event really belongs to this server: the product must
	 * be the server's plan product, the paying customer its owner, and the
	 * subscription/checkout the ones recorded for it. Metadata alone never binds.
	 * `product_mismatch`: everything fits but the product, on the subscription
	 * already recorded for the server (`resolveProductMismatch`).
	 */
	private verifyBinding(
		server: GameServerDoc,
		ev: PaymentEvent
	): BindingVerdict {
		const expected = this.expectedProducts(server);
		const recordedSub = server.billing?.subscriptionId ?? null;
		const recordedCheckout = server.billing?.checkoutId ?? null;
		const productMatches = Boolean(
			ev.productId && expected.includes(ev.productId)
		);
		const ownerMatches = ev.externalCustomerId === server.userId.toString();
		if (
			!productMatches &&
			ownerMatches &&
			recordedSub !== null &&
			ev.subscriptionId === recordedSub
		) {
			return "product_mismatch";
		}
		let reason: string | null = null;
		if (!productMatches) {
			reason = "product does not match the server's plan";
		} else if (!ownerMatches) {
			reason = "customer is not the server owner";
		} else if (
			recordedSub &&
			ev.subscriptionId &&
			recordedSub !== ev.subscriptionId
		) {
			reason = "subscription does not match";
		} else if (
			recordedCheckout &&
			ev.checkoutId &&
			recordedCheckout !== ev.checkoutId
		) {
			reason = "checkout does not match";
		}
		if (reason) {
			log.warn("billing event does not match server", {
				checkoutId: ev.checkoutId,
				productId: ev.productId,
				reason,
				serverId: server._id.toString(),
				subscriptionId: ev.subscriptionId,
			});
			return "rejected";
		}
		return "ok";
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
			// Duplicate webhooks revoke again; Polar answers 4xx, which is fine.
			log.warn("orphan subscription revoke failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
		}
	}

	/**
	 * The server whose recorded subscription is `subscriptionId` (no metadata
	 * fallback); a live one first, since a usage subscription is shared by
	 * the account's servers (money review #4).
	 */
	private findBoundServer(
		subscriptionId: string
	): Promise<GameServerDoc | null> {
		return boundServer(subscriptionId);
	}

	private async findServer(
		serverId: string | null,
		subscriptionId: string | null
	): Promise<GameServerDoc | null> {
		// A stored subscription binding always wins over the metadata hint.
		if (subscriptionId) {
			const bySubscription = await this.findBoundServer(subscriptionId);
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
