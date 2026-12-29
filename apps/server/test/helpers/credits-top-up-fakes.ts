import { CREDITS_CONFIG } from "@alchemy/shared/credits-config";

import type {
	AutoTopUpRecord,
	AutoTopUpSettings,
	AutoTopUpStore,
	TopUpAttempt,
} from "../../src/credits/auto-top-up-store";
import type {
	PolarTopUps,
	TopUpCharge,
	TopUpOrder,
	TopUpOrderRequest,
	TopUpOrderState,
} from "../../src/credits/polar-credits";
import type { FakePolarCredits } from "./credits-fakes";

/** Test doubles of auto top-up (unit tests only), next to `./credits-fakes`. */

/** The auto top-up store with the conditional writes of the MongoDB one. */
export class MemoryAutoTopUpStore implements AutoTopUpStore {
	readonly records = new Map<string, AutoTopUpRecord>();

	get(accountId: string): Promise<AutoTopUpRecord | null> {
		const record = this.records.get(accountId);
		return Promise.resolve(record ? structuredClone(record) : null);
	}

	saveSettings(accountId: string, settings: AutoTopUpSettings): Promise<void> {
		this.records.set(accountId, {
			accountId,
			attempt: null,
			creditedBefore: null,
			lastTopUpAt: null,
			month: "",
			spentCents: 0,
			...this.records.get(accountId),
			...settings,
			pausedReason: null,
		});
		return Promise.resolve();
	}

	claim(
		read: AutoTopUpRecord,
		attempt: TopUpAttempt,
		month: string,
		spentCents: number
	): Promise<boolean> {
		const record = this.records.get(read.accountId);
		if (
			!record?.enabled ||
			record.attempt ||
			record.pausedReason ||
			!Bun.deepEquals(record, read)
		) {
			return Promise.resolve(false);
		}
		Object.assign(record, { attempt: { ...attempt }, month, spentCents });
		return Promise.resolve(true);
	}

	takeOver(
		accountId: string,
		attempt: TopUpAttempt,
		startedAt: Date
	): Promise<boolean> {
		const held = this.held(accountId, attempt);
		if (held?.attempt) {
			held.attempt.startedAt = startedAt;
		}
		return Promise.resolve(Boolean(held));
	}

	saveOrder(
		accountId: string,
		attempt: TopUpAttempt,
		orderId: string
	): Promise<boolean> {
		const held = this.held(accountId, attempt);
		if (
			!(held?.enabled && held.attempt) ||
			held.attempt.orderId ||
			held.pausedReason ||
			held.consentAt?.getTime() !== attempt.consentAt.getTime()
		) {
			return Promise.resolve(false);
		}
		held.attempt.orderId = orderId;
		return Promise.resolve(true);
	}

	markPaid(
		accountId: string,
		attempt: TopUpAttempt,
		at: Date
	): Promise<boolean> {
		const record = this.records.get(accountId);
		if (record?.attempt?.id !== attempt.id) {
			return Promise.resolve(false);
		}
		record.attempt = null;
		record.creditedBefore = attempt.creditedUnits;
		record.lastTopUpAt = at;
		return Promise.resolve(true);
	}

	pause(
		accountId: string,
		reason: AutoTopUpRecord["pausedReason"],
		agreedBefore: Date
	): Promise<void> {
		const record = this.records.get(accountId);
		if (
			record?.enabled &&
			record.consentAt &&
			record.consentAt <= agreedBefore
		) {
			record.pausedReason = reason;
		}
		return Promise.resolve();
	}

	release(
		accountId: string,
		attempt: TopUpAttempt,
		reason: AutoTopUpRecord["pausedReason"]
	): Promise<boolean> {
		const held = this.held(accountId, attempt);
		if (held) {
			held.attempt = null;
			held.pausedReason = reason ?? held.pausedReason;
			held.spentCents -= attempt.priceCents;
		}
		return Promise.resolve(Boolean(held));
	}

	private held(
		accountId: string,
		attempt: TopUpAttempt
	): AutoTopUpRecord | null {
		const record = this.records.get(accountId);
		return record?.attempt?.id === attempt.id &&
			record.attempt.startedAt.getTime() === attempt.startedAt.getTime()
			? record
			: null;
	}
}

/**
 * Orders on a saved payment method. A charge pays its order once and then
 * credits the pack, unless `onCharge` answers something else first.
 */
export class FakePolarTopUps implements PolarTopUps {
	readonly orders = new Map<
		string,
		{ request: TopUpOrderRequest; state: TopUpOrderState }
	>();
	readonly chargeCalls: string[] = [];
	/** Runs before an order is created (a slow or failing Polar). */
	onCreate: (() => Promise<TopUpOrder | null>) | null = null;
	/** Runs before a charge; null goes on to charge the order. */
	onCharge: ((orderId: string) => Promise<TopUpCharge | null>) | null = null;
	/** False: the pack product has no credits benefit. */
	addsCredits = true;
	private readonly polar: FakePolarCredits;

	constructor(polar: FakePolarCredits) {
		this.polar = polar;
	}

	/** The orders that took money. */
	get paidOrders(): number {
		return [...this.orders.values()].filter(({ state }) => state === "paid")
			.length;
	}

	async createOrder(request: TopUpOrderRequest): Promise<TopUpOrder> {
		const early = await this.onCreate?.();
		if (early) {
			return early;
		}
		const orderId = `order-${this.orders.size + 1}`;
		this.orders.set(orderId, { request, state: "draft" });
		return { orderId, status: "created" };
	}

	async chargeOrder(orderId: string): Promise<TopUpCharge> {
		this.chargeCalls.push(orderId);
		const early = await this.onCharge?.(orderId);
		if (early) {
			return early;
		}
		this.pay(orderId);
		return { status: "paid" };
	}

	/** Take the money of a draft order and credit its pack, once. */
	pay(orderId: string): void {
		const order = this.orders.get(orderId);
		if (order?.state !== "draft") {
			return;
		}
		order.state = "paid";
		const pack = CREDITS_CONFIG.packs.find(
			({ id }) => id === order.request.packId
		);
		if (this.addsCredits && pack) {
			this.polar.grant(order.request.accountId, pack.credits);
		}
	}

	orderState(orderId: string): Promise<TopUpOrderState> {
		return Promise.resolve(this.orders.get(orderId)?.state ?? "void");
	}
}
