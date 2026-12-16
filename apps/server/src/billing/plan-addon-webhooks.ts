import type { PolarWebhookHandlers } from "@alchemy/auth";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	EXTRA_MEMORY_ADDON_ID,
	EXTRA_SERVERS_ADDON_ID,
	type PlanAddonId,
} from "@alchemy/shared/plan-addons";

import { createLogger } from "../lib/logger";
import type { JobQueue } from "../provisioner/queue";
import { type ActivityInput, logActivity } from "../services/activity";
import { restartForPlanAddons } from "../services/plan-addons-stack";
import {
	MongoPlanAddonsStore,
	type PlanAddonsStore,
} from "../services/plan-addons-store";
import type { ServerStore } from "../services/server-store";
import { PLAN_ADDON_METADATA_KEY } from "./plan-addon-polar";
import { liftSuspension, suspendServer } from "./suspension";

const log = createLogger("plan-addon-webhooks");

type Metadata = Record<string, unknown> | null | undefined;

/** Subscription statuses that end the add-on (as for a server's plan). */
const LAPSED = new Set([
	"past_due",
	"unpaid",
	"canceled",
	"incomplete_expired",
]);
const PAYMENT_FAILED = new Set(["past_due", "unpaid"]);

/** The plan add-on a webhook's metadata names, or null (any other payment). */
export function planAddonOf(...sources: Metadata[]): PlanAddonId | null {
	for (const metadata of sources) {
		const value = metadata?.[PLAN_ADDON_METADATA_KEY];
		if (value === EXTRA_MEMORY_ADDON_ID || value === EXTRA_SERVERS_ADDON_ID) {
			return value;
		}
	}
	return null;
}

function serverIdOf(...sources: Metadata[]): string | null {
	for (const metadata of sources) {
		const value = metadata?.serverId;
		if (typeof value === "string" && value.length > 0) {
			return value;
		}
	}
	return null;
}

interface Deps {
	/** The records of the add-ons (MongoDB by default). */
	addons?: PlanAddonsStore;
	/** The activity log (MongoDB by default). */
	logActivity?: (entry: ActivityInput) => Promise<void>;
	queue: JobQueue;
	store: ServerStore;
}

interface Event {
	addonId: PlanAddonId;
	checkoutId?: string | null;
	periodEnd?: Date | null;
	serverId: string;
	status?: string;
	subscriptionId: string | null;
}

/**
 * Webhooks of plan add-on subscriptions. A payment applies the units the
 * checkout bought and records the subscription and its period; a renewal
 * moves the period; an ended or failed subscription takes the units away
 * (extra memory goes back to the plan's type, extra servers are suspended).
 */
export class PlanAddonWebhooks {
	private readonly deps: Deps;

	constructor(deps: Deps) {
		this.deps = deps;
	}

	private get records(): PlanAddonsStore {
		return this.deps.addons ?? new MongoPlanAddonsStore();
	}

	private async note(
		entry: Pick<ActivityInput, "message" | "metadata" | "serverId">
	): Promise<void> {
		const write = this.deps.logActivity ?? logActivity;
		await write({ ...entry, type: "server.plan_addons" });
	}

	/** A paid order or an active subscription. */
	async paid(event: Event): Promise<void> {
		const { addonId, serverId } = event;
		const server = await this.deps.store.findById(serverId);
		if (!server) {
			return;
		}
		const memory = addonId === EXTRA_MEMORY_ADDON_ID;
		const stored = await this.records.get(serverId);
		const openCheckout = memory
			? stored.memoryCheckoutId
			: stored.serversCheckoutId;
		const subscriptionId = memory
			? stored.memorySubscriptionId
			: stored.serversSubscriptionId;
		const periodEnd = event.periodEnd ?? null;
		if (openCheckout && event.checkoutId === openCheckout) {
			// The first payment: the units the checkout bought start now.
			await this.records.patch(
				serverId,
				memory
					? {
							extraMemoryGb: stored.memoryPendingGb,
							memoryCheckoutId: null,
							memoryPendingGb: 0,
							memoryPeriodEnd: periodEnd,
							memorySubscriptionId: event.subscriptionId,
						}
					: {
							extraServers: stored.serversPendingCount,
							serversCheckoutId: null,
							serversPendingCount: 0,
							serversPeriodEnd: periodEnd,
							serversSubscriptionId: event.subscriptionId,
						}
			);
			await this.note({
				message: memory
					? `Extra memory paid: ${stored.memoryPendingGb} GB`
					: `Extra servers paid: ${stored.serversPendingCount}`,
				serverId,
			});
			if (memory) {
				await restartForPlanAddons(this.deps, server);
			} else {
				await this.liftExtraServers(serverId);
			}
			return;
		}
		if (subscriptionId && subscriptionId === event.subscriptionId) {
			if (periodEnd) {
				await this.records.patch(
					serverId,
					memory
						? { memoryPeriodEnd: periodEnd }
						: { serversPeriodEnd: periodEnd }
				);
			}
			return;
		}
		log.warn("plan add-on payment matches no checkout or subscription", {
			addonId,
			serverId,
			subscriptionId: event.subscriptionId,
		});
	}

	/** The subscription ended or failed: the units go. */
	async lapsed(event: Event): Promise<void> {
		const { addonId, serverId } = event;
		const server = await this.deps.store.findById(serverId);
		if (!server) {
			return;
		}
		const memory = addonId === EXTRA_MEMORY_ADDON_ID;
		const stored = await this.records.get(serverId);
		const recorded = memory
			? stored.memorySubscriptionId
			: stored.serversSubscriptionId;
		// An old subscription ending (already replaced) changes nothing.
		if (recorded !== event.subscriptionId) {
			return;
		}
		await this.records.patch(
			serverId,
			memory
				? {
						extraMemoryGb: 0,
						memoryPeriodEnd: null,
						memorySubscriptionId: null,
					}
				: {
						extraServers: 0,
						serversPeriodEnd: null,
						serversSubscriptionId: null,
					}
		);
		await this.note({
			message: memory
				? "Extra memory ended: the subscription is over"
				: "Extra servers ended: the subscription is over",
			metadata: { subscriptionId: event.subscriptionId },
			serverId,
		});
		if (memory) {
			await restartForPlanAddons(this.deps, server);
			return;
		}
		const paymentFailed = PAYMENT_FAILED.has(event.status ?? "");
		const extra = await GameServer.find({
			extraServerOf: serverId,
			status: { $ne: "deleted" },
		}).exec();
		for (const doc of extra) {
			await suspendServer(this.deps, doc, {
				paymentFailed,
				reason: "its extra server subscription ended",
				subscriptionId: event.subscriptionId,
			});
		}
	}

	/** Paying again wakes the extra servers that were suspended. */
	private async liftExtraServers(serverId: string): Promise<void> {
		const suspended = await GameServer.find({
			extraServerOf: serverId,
			suspendedAt: { $ne: null },
		}).exec();
		for (const doc of suspended) {
			await liftSuspension(this.deps, doc);
		}
	}
}

/**
 * `handlers` with the plan add-on events taken out first: they carry
 * `metadata.planAddon` and must never reach the plan's own payment
 * handling (they would look like a payment of the server's plan).
 */
export function withPlanAddonWebhooks(
	handlers: PolarWebhookHandlers,
	addons: PlanAddonWebhooks
): PolarWebhookHandlers {
	return {
		...handlers,
		onOrderPaid: async (payload) => {
			const order = payload.data;
			const addonId = planAddonOf(order.metadata, order.subscription?.metadata);
			const serverId = serverIdOf(order.metadata, order.subscription?.metadata);
			if (!addonId) {
				return await handlers.onOrderPaid?.(payload);
			}
			if (serverId) {
				await addons.paid({
					addonId,
					checkoutId: order.checkoutId,
					periodEnd: order.subscription?.currentPeriodEnd ?? null,
					serverId,
					subscriptionId: order.subscriptionId,
				});
			}
		},
		onSubscriptionActive: async (payload) => {
			const sub = payload.data;
			const addonId = planAddonOf(sub.metadata);
			const serverId = serverIdOf(sub.metadata);
			if (!addonId) {
				return await handlers.onSubscriptionActive?.(payload);
			}
			if (serverId) {
				await addons.paid({
					addonId,
					checkoutId: sub.checkoutId,
					periodEnd: sub.currentPeriodEnd,
					serverId,
					subscriptionId: sub.id,
				});
			}
		},
		onSubscriptionCanceled: async (payload) => {
			const sub = payload.data;
			if (!planAddonOf(sub.metadata)) {
				return await handlers.onSubscriptionCanceled?.(payload);
			}
			// Cancelled at the period end: the units stay until it ends.
		},
		onSubscriptionRevoked: async (payload) => {
			const sub = payload.data;
			const addonId = planAddonOf(sub.metadata);
			const serverId = serverIdOf(sub.metadata);
			if (!addonId) {
				return await handlers.onSubscriptionRevoked?.(payload);
			}
			if (serverId) {
				await addons.lapsed({
					addonId,
					serverId,
					status: "revoked",
					subscriptionId: sub.id,
				});
			}
		},
		onSubscriptionUpdated: async (payload) => {
			const sub = payload.data;
			const addonId = planAddonOf(sub.metadata);
			const serverId = serverIdOf(sub.metadata);
			if (!addonId) {
				return await handlers.onSubscriptionUpdated?.(payload);
			}
			if (!serverId) {
				return;
			}
			const event = {
				addonId,
				checkoutId: sub.checkoutId,
				periodEnd: sub.currentPeriodEnd,
				serverId,
				status: sub.status,
				subscriptionId: sub.id,
			};
			if (LAPSED.has(sub.status)) {
				await addons.lapsed(event);
			} else if (sub.status === "active") {
				await addons.paid(event);
			}
		},
	};
}
