import type { PolarWebhookHandlers } from "@alchemy/auth";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { GameServerPlanAddons } from "@alchemy/db/models/game-server-plan-addons";
import {
	EXTRA_MEMORY_ADDON_ID,
	EXTRA_SERVERS_ADDON_ID,
	extraMemoryMaxGb,
	MAX_EXTRA_SERVERS,
	type PlanAddonId,
} from "@alchemy/shared/plan-addons";
import { PLANS } from "@alchemy/shared/plans";

import { createLogger } from "../lib/logger";
import { waitWithLease } from "../lib/server-action-lock";
import type { JobQueue } from "../provisioner/queue";
import { type ActivityInput, logActivity } from "../services/activity";
import { restartForPlanAddons } from "../services/plan-addons-stack";
import {
	MongoPlanAddonsStore,
	type PlanAddonsStore,
	planAddonsLockName,
} from "../services/plan-addons-store";
import type { ServerStore } from "../services/server-store";
import {
	PLAN_ADDON_METADATA_KEY,
	type PlanAddonSubscription,
	type PlanAddonSubscriptions,
} from "./plan-addon-polar";
import { refundEndsPlan } from "./refunds";
import { liftSuspension, suspendServer } from "./suspension";

const log = createLogger("plan-addon-webhooks");

type Metadata = Record<string, unknown> | null | undefined;

const PAYMENT_FAILED = new Set(["past_due", "unpaid"]);
const ENDED = new Set(["canceled", "incomplete_expired"]);
const GONE: GameServerDoc["status"][] = ["deleted", "deleting"];
/** An event waits this long for a change that runs; Polar sends it again. */
const LEASE_MS = 60_000;
const MAX_WAIT_MS = 8000;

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

/** The server a webhook's metadata names ("" when it names none). */
function serverIdOf(...sources: Metadata[]): string {
	for (const metadata of sources) {
		const value = metadata?.serverId;
		if (typeof value === "string" && value.length > 0) {
			return value;
		}
	}
	return "";
}

interface Deps {
	/** The records of the add-ons (MongoDB by default). */
	addons?: PlanAddonsStore;
	/** The activity log (MongoDB by default). */
	logActivity?: (entry: ActivityInput) => Promise<void>;
	/** Null without Polar: there are no events then. */
	payments: PlanAddonSubscriptions | null;
	queue: JobQueue;
	store: ServerStore;
}

interface Event {
	addonId: PlanAddonId;
	/** The order that was paid; null for an event of the subscription. */
	paidOrderId: string | null;
	serverId: string;
	subscriptionId: string;
}

/**
 * One add-on of the server's record. No units with a subscription recorded:
 * its payment failed, and the units come back once it is paid.
 */
interface AddonRecord {
	periodEnd: Date | null;
	subscriptionId: string | null;
	units: number;
}

function readRecord(
	addonId: PlanAddonId,
	stored: GameServerPlanAddons
): AddonRecord {
	return addonId === EXTRA_MEMORY_ADDON_ID
		? {
				periodEnd: stored.memoryPeriodEnd,
				subscriptionId: stored.memorySubscriptionId,
				units: stored.extraMemoryGb,
			}
		: {
				periodEnd: stored.serversPeriodEnd,
				subscriptionId: stored.serversSubscriptionId,
				units: stored.extraServers,
			};
}

function recordPatch(
	addonId: PlanAddonId,
	record: AddonRecord
): Partial<GameServerPlanAddons> {
	if (addonId === EXTRA_MEMORY_ADDON_ID) {
		return {
			extraMemoryGb: record.units,
			memoryPeriodEnd: record.periodEnd,
			memorySubscriptionId: record.subscriptionId,
		};
	}
	return {
		extraServers: record.units,
		serversPeriodEnd: record.periodEnd,
		serversSubscriptionId: record.subscriptionId,
	};
}

/**
 * The units a subscription pays for on this server, or null when it cannot
 * serve it: another add-on or plan's product, more than the plan takes, or
 * one more subscription next to a paid one.
 */
function unitsFor(
	payments: PlanAddonSubscriptions,
	server: GameServerDoc,
	event: Pick<Event, "addonId" | "subscriptionId">,
	before: AddonRecord,
	live: PlanAddonSubscription
): number | null {
	const { addonId, subscriptionId } = event;
	const plan = PLANS[server.planId];
	let max = 0;
	if (addonId === EXTRA_SERVERS_ADDON_ID) {
		max = MAX_EXTRA_SERVERS;
	} else if (plan) {
		max = extraMemoryMaxGb(plan, server.location);
	}
	const expected = payments.productFor(addonId, server);
	if (before.units > 0 && before.subscriptionId) {
		if (
			before.subscriptionId !== subscriptionId ||
			(live.productId !== expected && payments.sells(live.productId))
		) {
			return null;
		}
		// A product or a limit the platform changed since keeps its customers.
		return live.seats === null
			? before.units
			: Math.min(live.seats, Math.max(max, before.units));
	}
	const seats = live.seats ?? 0;
	return live.productId === expected && seats >= 1 && seats <= max
		? seats
		: null;
}

/**
 * Webhooks of plan add-on subscriptions. Every event reads the subscription
 * from Polar first and brings the server in line with it, so late, repeated
 * and out-of-order events all lead to the same record: the units are the
 * seats that are paid, a failed payment takes them away until it goes
 * through, and an ended subscription takes them away for good (extra memory
 * goes back to the plan's type, extra servers are suspended).
 */
export class PlanAddonWebhooks {
	private readonly deps: Deps;

	constructor(deps: Deps) {
		this.deps = deps;
	}

	private get records(): PlanAddonsStore {
		return this.deps.addons ?? new MongoPlanAddonsStore();
	}

	private async note(event: Event, message: string): Promise<void> {
		const write = this.deps.logActivity ?? logActivity;
		await write({
			message,
			metadata: { subscriptionId: event.subscriptionId },
			serverId: event.serverId,
			type: "server.plan_addons",
		});
	}

	/** Bring the server in line with a subscription, one event at a time. */
	async sync(event: Event): Promise<void> {
		const { payments } = this.deps;
		if (!payments) {
			return;
		}
		await waitWithLease(
			planAddonsLockName(event.serverId),
			LEASE_MS,
			() => this.syncHeld(payments, event),
			MAX_WAIT_MS
		);
	}

	private async syncHeld(
		payments: PlanAddonSubscriptions,
		event: Event
	): Promise<void> {
		const { addonId, paidOrderId, serverId, subscriptionId } = event;
		const server = serverId ? await this.deps.store.findById(serverId) : null;
		const live = await payments.current(subscriptionId);
		const ended = ENDED.has(live.status);
		if (
			!server ||
			GONE.includes(server.status) ||
			server.desiredState === "deleted"
		) {
			if (paidOrderId && !ended) {
				await payments.giveBack(paidOrderId, subscriptionId);
			}
			return;
		}
		const stored = await this.records.get(serverId);
		if (stored.closingSubscriptionIds.includes(subscriptionId)) {
			// Removed: it only waits for its last invoice and must not renew.
			return ended || live.ending ? undefined : payments.close(subscriptionId);
		}
		const before = readRecord(addonId, stored);
		const recorded = before.subscriptionId === subscriptionId;
		if (ended) {
			if (recorded) {
				await this.end(event, server, before);
			}
			return;
		}
		const units = unitsFor(payments, server, event, before, live);
		const paymentFailed = PAYMENT_FAILED.has(live.status);
		if (units === null && paidOrderId) {
			await payments.giveBack(paidOrderId, subscriptionId);
			await this.note(
				event,
				`${addonLabel(addonId)}: a payment that does not fit this server was refunded`
			);
			if (recorded) {
				await this.end(event, server, before);
			}
		} else if (units === null || paymentFailed) {
			if (recorded) {
				await this.lapse(event, server, before, paymentFailed);
			}
		} else if (live.status === "active") {
			await this.apply(event, server, before, {
				periodEnd: live.periodEnd,
				subscriptionId,
				units,
			});
		}
	}

	/** The units that are paid now; an open checkout is done with. */
	private async apply(
		event: Event,
		server: GameServerDoc,
		before: AddonRecord,
		after: AddonRecord
	): Promise<void> {
		const { addonId, serverId } = event;
		const older = before.subscriptionId;
		if (older && older !== after.subscriptionId) {
			// Bought again after a failed payment: the old one must not renew.
			await this.deps.payments?.stop(older);
		}
		await this.records.patch(serverId, {
			...recordPatch(addonId, after),
			...(addonId === EXTRA_MEMORY_ADDON_ID
				? { memoryCheckoutId: null, memoryPendingGb: 0 }
				: { serversCheckoutId: null, serversPendingCount: 0 }),
		});
		await this.noteUnits(event, before.units, after.units);
		await this.settleServer(event, server, before.units, after.units, false);
	}

	/** The subscription is over: the units go for good. */
	private end(
		event: Event,
		server: GameServerDoc,
		before: AddonRecord
	): Promise<void> {
		return this.takeUnits(event, server, before, {
			paymentFailed: false,
			subscriptionId: null,
			text: "ended: the subscription is over",
		});
	}

	/** Not paid now: the units go until the same subscription pays again. */
	private lapse(
		event: Event,
		server: GameServerDoc,
		before: AddonRecord,
		paymentFailed: boolean
	): Promise<void> {
		return this.takeUnits(event, server, before, {
			paymentFailed,
			subscriptionId: event.subscriptionId,
			text: paymentFailed
				? "stopped: the payment failed. It comes back once it is paid"
				: "stopped: its subscription is for something else now",
		});
	}

	private async takeUnits(
		event: Event,
		server: GameServerDoc,
		before: AddonRecord,
		why: { paymentFailed: boolean; subscriptionId: string | null; text: string }
	): Promise<void> {
		const { addonId, serverId } = event;
		await this.records.patch(
			serverId,
			recordPatch(addonId, {
				periodEnd: null,
				subscriptionId: why.subscriptionId,
				units: 0,
			})
		);
		if (before.units > 0) {
			await this.note(event, `${addonLabel(addonId)} ${why.text}`);
		}
		await this.settleServer(event, server, before.units, 0, why.paymentFailed);
	}

	private async noteUnits(
		event: Event,
		before: number,
		after: number
	): Promise<void> {
		if (before === after) {
			return;
		}
		const amount =
			event.addonId === EXTRA_MEMORY_ADDON_ID ? `${after} GB` : `${after}`;
		await this.note(
			event,
			after > before
				? `${addonLabel(event.addonId)} paid: ${amount}`
				: `${addonLabel(event.addonId)} lowered to ${amount}`
		);
	}

	/** The machine (extra memory) or the extra servers follow the units. */
	private async settleServer(
		event: Event,
		server: GameServerDoc,
		before: number,
		after: number,
		paymentFailed: boolean
	): Promise<void> {
		if (event.addonId === EXTRA_SERVERS_ADDON_ID) {
			await this.settleExtraServers(event, after, paymentFailed);
		} else if (before !== after) {
			await restartForPlanAddons(this.deps, server);
		}
	}

	/**
	 * As many extra servers run as are paid: suspended ones are lifted up to
	 * that number and the rest is suspended, the oldest servers first in use.
	 */
	private async settleExtraServers(
		event: Event,
		paid: number,
		paymentFailed: boolean
	): Promise<void> {
		const extra = await GameServer.find({
			desiredState: { $ne: "deleted" },
			extraServerOf: event.serverId,
			status: { $nin: GONE },
		})
			.sort({ createdAt: 1 })
			.exec();
		const running = extra.filter((doc) => !doc.suspendedAt);
		const suspended = extra.filter((doc) => doc.suspendedAt);
		const lifted = Math.max(0, paid - running.length);
		for (const doc of suspended.slice(0, lifted)) {
			await liftSuspension(this.deps, doc);
		}
		for (const doc of [...running.slice(paid), ...suspended.slice(lifted)]) {
			await suspendServer(this.deps, doc, {
				paymentFailed,
				reason: "its extra server subscription ended",
				subscriptionId: event.subscriptionId,
			});
		}
	}

	/** The whole running period was refunded: the add-on is not paid. */
	async refunded(
		event: Pick<Event, "addonId" | "serverId" | "subscriptionId">
	): Promise<void> {
		const { addonId, serverId, subscriptionId } = event;
		const stored = readRecord(addonId, await this.records.get(serverId));
		if (this.deps.payments && stored.subscriptionId === subscriptionId) {
			// Its `subscription.revoked` event then changes the record.
			await this.deps.payments.stop(subscriptionId);
		}
	}
}

function addonLabel(addonId: PlanAddonId): string {
	return addonId === EXTRA_MEMORY_ADDON_ID ? "Extra memory" : "Extra servers";
}

interface SubscriptionEvent {
	data: { id: string; metadata: Metadata };
}

/**
 * `handlers` with the plan add-on events taken out first: they carry
 * `metadata.planAddon` and must never reach the plan's own payment
 * handling (they would look like a payment of the server's plan).
 */
export function withPlanAddonWebhooks(
	handlers: PolarWebhookHandlers,
	addons: Pick<PlanAddonWebhooks, "refunded" | "sync">
): PolarWebhookHandlers {
	const subscription =
		<T extends SubscriptionEvent>(
			next: ((payload: T) => Promise<void>) | undefined
		) =>
		async (payload: T): Promise<void> => {
			const { id, metadata } = payload.data;
			const addonId = planAddonOf(metadata);
			if (!addonId) {
				await next?.(payload);
				return;
			}
			await addons.sync({
				addonId,
				paidOrderId: null,
				serverId: serverIdOf(metadata),
				subscriptionId: id,
			});
		};
	return {
		...handlers,
		onOrderPaid: async (payload) => {
			const order = payload.data;
			const sources = [order.metadata, order.subscription?.metadata];
			const addonId = planAddonOf(...sources);
			if (!addonId) {
				return await handlers.onOrderPaid?.(payload);
			}
			if (!order.subscriptionId) {
				log.error("plan add-on order without a subscription", {
					orderId: order.id,
				});
				return;
			}
			await addons.sync({
				addonId,
				paidOrderId: order.id,
				serverId: serverIdOf(...sources),
				subscriptionId: order.subscriptionId,
			});
		},
		onOrderRefunded: async (payload) => {
			const order = payload.data;
			const sources = [order.metadata, order.subscription?.metadata];
			const addonId = planAddonOf(...sources);
			if (!addonId) {
				return await handlers.onOrderRefunded?.(payload);
			}
			const serverId = serverIdOf(...sources);
			if (serverId && order.subscriptionId && refundEndsPlan(order)) {
				await addons.refunded({
					addonId,
					serverId,
					subscriptionId: order.subscriptionId,
				});
			}
		},
		onSubscriptionActive: subscription(handlers.onSubscriptionActive),
		onSubscriptionCanceled: subscription(handlers.onSubscriptionCanceled),
		onSubscriptionRevoked: subscription(handlers.onSubscriptionRevoked),
		onSubscriptionUncanceled: subscription(handlers.onSubscriptionUncanceled),
		onSubscriptionUpdated: subscription(handlers.onSubscriptionUpdated),
	};
}
