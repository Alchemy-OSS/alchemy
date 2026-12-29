import type { PolarWebhookHandlers } from "@alchemy/auth";
import type { GameServerPlanStorage } from "@alchemy/db/models/game-server-plan-storage";
import {
	MAX_PLAN_STORAGE_GB,
	PLAN_STORAGE_ADDON_ID,
} from "@alchemy/shared/plan-storage";

import { createLogger } from "../lib/logger";
import type { JobQueue } from "../provisioner/queue";
import { type ActivityInput, logActivity } from "../services/activity";
import { settlePlanStorage } from "../services/plan-storage-stack";
import {
	MongoPlanStorageStore,
	type PlanStorageStore,
} from "../services/plan-storage-store";
import type { ServerStore } from "../services/server-store";
import { PLAN_ADDON_METADATA_KEY } from "./plan-addon-polar";
import type {
	PlanStoragePayments,
	PlanStorageSubscription,
} from "./plan-storage-polar";
import { refundEndsPlan } from "./refunds";

const log = createLogger("plan-storage-webhooks");

type Metadata = Record<string, unknown> | null | undefined;

const PAYMENT_FAILED = new Set(["past_due", "unpaid"]);
const ENDED = new Set(["canceled", "incomplete_expired"]);
const GONE = new Set(["deleted", "deleting"]);
/** Tries of a write that another payment event overtook. */
const TRIES = 3;

/**
 * The server a storage payment is for, or null for any other payment. A
 * storage payment that names no server gives an empty string.
 */
export function planStorageServerOf(...sources: Metadata[]): string | null {
	for (const metadata of sources) {
		if (metadata?.[PLAN_ADDON_METADATA_KEY] === PLAN_STORAGE_ADDON_ID) {
			const { serverId } = metadata;
			return typeof serverId === "string" ? serverId : "";
		}
	}
	return null;
}

interface PlanStorageEvent {
	/** The order that was paid; null for an event of the subscription. */
	paidOrderId: string | null;
	serverId: string;
	subscriptionId: string;
}

/**
 * The record after an event, from the subscription as Polar has it now.
 * GB rise only with a paid order; any other event can only lower them, so
 * seats someone added but did not pay yet give no disk.
 */
export function nextPlanStorage(
	stored: GameServerPlanStorage,
	live: PlanStorageSubscription,
	event: { paid: boolean; subscriptionId: string },
	now: Date
): GameServerPlanStorage {
	const seats = Math.min(live.seats ?? 0, MAX_PLAN_STORAGE_GB);
	if (ENDED.has(live.status)) {
		return {
			...stored,
			gb: 0,
			lapsedAt: stored.diskGb > 0 ? (stored.lapsedAt ?? now) : null,
			periodEnd: null,
			subscriptionId: null,
		};
	}
	if (PAYMENT_FAILED.has(live.status)) {
		return {
			...stored,
			gb: Math.min(stored.gb, seats),
			lapsedAt: stored.lapsedAt ?? now,
		};
	}
	if (live.status !== "active") {
		return stored;
	}
	const first = stored.subscriptionId !== event.subscriptionId;
	return {
		...stored,
		...(first ? { checkoutId: null, pendingGb: 0 } : {}),
		gb: event.paid ? seats : Math.min(stored.gb, seats),
		lapsedAt: null,
		periodEnd: live.periodEnd,
		subscriptionId: event.subscriptionId,
	};
}

/** The fields an event changed (dates by their time). */
function changes(
	before: GameServerPlanStorage,
	after: GameServerPlanStorage
): Partial<GameServerPlanStorage> {
	const value = (field: unknown) =>
		field instanceof Date ? field.getTime() : field;
	return Object.fromEntries(
		Object.entries(after).filter(
			([key, field]) =>
				value(field) !== value(before[key as keyof GameServerPlanStorage])
		)
	) as Partial<GameServerPlanStorage>;
}

export interface PlanStorageWebhookDeps {
	/** The activity log (MongoDB by default). */
	logActivity?: (entry: ActivityInput) => Promise<void>;
	now?: () => Date;
	/** Null without Polar: there are no events then. */
	payments: PlanStoragePayments | null;
	queue: JobQueue;
	/** The records of the storage (MongoDB by default). */
	records?: PlanStorageStore;
	store: ServerStore;
}

/**
 * Webhooks of extra storage subscriptions (#82). Every event reads the
 * subscription from Polar first, so late, repeated and out-of-order events
 * all lead to the same record.
 */
export class PlanStorageWebhooks {
	private readonly deps: PlanStorageWebhookDeps;

	constructor(deps: PlanStorageWebhookDeps) {
		this.deps = deps;
	}

	private get records(): PlanStorageStore {
		return this.deps.records ?? new MongoPlanStorageStore();
	}

	/** Bring the server's record and its machine in line with Polar. */
	async sync(event: PlanStorageEvent): Promise<void> {
		const { payments, store } = this.deps;
		const { paidOrderId, serverId, subscriptionId } = event;
		if (!payments) {
			return;
		}
		const live = await payments.current(subscriptionId);
		const buys = paidOrderId !== null && live.status === "active";
		const server = serverId ? await store.findById(serverId) : null;
		if (
			!server ||
			GONE.has(server.status) ||
			server.desiredState === "deleted"
		) {
			if (buys) {
				await payments.giveBack(paidOrderId, subscriptionId);
			}
			return;
		}
		for (let attempt = 0; attempt < TRIES; attempt += 1) {
			const before = await this.records.get(serverId);
			if (before.subscriptionId !== subscriptionId) {
				if (!buys) {
					// An old subscription, or one that is not paid yet.
					return;
				}
				if (before.subscriptionId) {
					// A second checkout was paid: one server has one subscription.
					await payments.giveBack(paidOrderId, subscriptionId);
					return;
				}
			}
			const after = nextPlanStorage(
				before,
				live,
				{ paid: paidOrderId !== null, subscriptionId },
				this.deps.now?.() ?? new Date()
			);
			const patch = changes(before, after);
			const saved =
				Object.keys(patch).length === 0 ||
				(await this.records.patch(serverId, patch, {
					gb: before.gb,
					lapsedAt: before.lapsedAt,
					subscriptionId: before.subscriptionId,
				}));
			if (saved) {
				await this.note(serverId, before, after);
				await settlePlanStorage(
					{ ...this.deps, records: this.records },
					server,
					before,
					after
				);
				return;
			}
		}
		// Thrown, so Polar sends the event again.
		throw new Error("Extra storage record kept changing; the event is retried");
	}

	/** The whole running period was refunded: the storage is not paid. */
	async refunded(serverId: string, subscriptionId: string): Promise<void> {
		const stored = await this.records.get(serverId);
		if (this.deps.payments && stored.subscriptionId === subscriptionId) {
			// Its `subscription.revoked` event then changes the record.
			await this.deps.payments.end(subscriptionId);
		}
	}

	private async note(
		serverId: string,
		before: GameServerPlanStorage,
		after: GameServerPlanStorage
	): Promise<void> {
		let message: string | null = null;
		if (after.gb > before.gb) {
			message = `Extra storage paid: ${after.gb} GB`;
		} else if (after.lapsedAt && !before.lapsedAt) {
			message =
				"Extra storage is no longer paid. The files are kept; the server starts again once it is paid";
		} else if (after.gb < before.gb) {
			message = `Extra storage reduced to ${after.gb} GB`;
		} else if (before.lapsedAt && !after.lapsedAt) {
			message = "Extra storage is paid again";
		}
		if (message) {
			await (this.deps.logActivity ?? logActivity)({
				message,
				serverId,
				type: "server.plan_addons",
			});
		}
	}
}

interface SubscriptionEvent {
	data: { id: string; metadata: Metadata };
}

/**
 * `handlers` with the extra storage events taken out first: they carry
 * `metadata.planAddon: "plan-storage"` and must never look like a payment
 * of the server's plan.
 */
export function withPlanStorageWebhooks(
	handlers: PolarWebhookHandlers,
	storage: Pick<PlanStorageWebhooks, "refunded" | "sync">
): PolarWebhookHandlers {
	const subscription =
		<T extends SubscriptionEvent>(
			next: ((payload: T) => Promise<void>) | undefined
		) =>
		async (payload: T): Promise<void> => {
			const { id, metadata } = payload.data;
			const serverId = planStorageServerOf(metadata);
			if (serverId === null) {
				await next?.(payload);
				return;
			}
			await storage.sync({ paidOrderId: null, serverId, subscriptionId: id });
		};
	return {
		...handlers,
		onOrderPaid: async (payload) => {
			const order = payload.data;
			const serverId = planStorageServerOf(
				order.metadata,
				order.subscription?.metadata
			);
			if (serverId === null) {
				return await handlers.onOrderPaid?.(payload);
			}
			if (!order.subscriptionId) {
				log.error("extra storage order without a subscription", {
					orderId: order.id,
				});
				return;
			}
			await storage.sync({
				paidOrderId: order.id,
				serverId,
				subscriptionId: order.subscriptionId,
			});
		},
		onOrderRefunded: async (payload) => {
			const order = payload.data;
			const serverId = planStorageServerOf(
				order.metadata,
				order.subscription?.metadata
			);
			if (serverId === null) {
				return await handlers.onOrderRefunded?.(payload);
			}
			if (serverId && order.subscriptionId && refundEndsPlan(order)) {
				await storage.refunded(serverId, order.subscriptionId);
			}
		},
		onSubscriptionActive: subscription(handlers.onSubscriptionActive),
		onSubscriptionCanceled: subscription(handlers.onSubscriptionCanceled),
		onSubscriptionRevoked: subscription(handlers.onSubscriptionRevoked),
		onSubscriptionUncanceled: subscription(handlers.onSubscriptionUncanceled),
		onSubscriptionUpdated: subscription(handlers.onSubscriptionUpdated),
	};
}
