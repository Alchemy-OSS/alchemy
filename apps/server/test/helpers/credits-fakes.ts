import {
	WALLET_DEBIT_IDS_KEPT,
	WALLET_RECENT_CHARGES_KEPT,
} from "@alchemy/shared/credits";
import {
	CREDITS_CONFIG,
	type CreditsConfig,
} from "@alchemy/shared/credits-config";

import {
	type CreditsServicesOptions,
	createCreditsServices,
} from "../../src/credits";
import {
	type DailySpendRecord,
	type DailySpendStore,
	fitsUnderCap,
} from "../../src/credits/daily-spend-store";
import type { Hold } from "../../src/credits/holds";
import type {
	CreditUsageEvent,
	PackRefund,
	PolarCredits,
	PolarCreditsBalance,
} from "../../src/credits/polar-credits";
import {
	type DebitOutcome,
	type DueCharge,
	hasCharge,
	maySpend,
	toOutboxCharge,
	type WalletCharge,
	type WalletRecord,
	type WalletStore,
} from "../../src/credits/wallet-store";
import type { OpsEvent } from "../../src/services/platform-watchdog";
import { MemoryAutoTopUpStore } from "./credits-top-up-fakes";

/**
 * Test doubles of the credits wallet (unit tests only, never wired into
 * the server). The stores apply each method's rule synchronously, so a
 * method is as atomic as the MongoDB store's single conditional write.
 */

/** A clock tests move by hand. */
export function testClock(start: string | Date) {
	let current = new Date(start).getTime();
	return {
		advance(ms: number) {
			current += ms;
		},
		now: () => new Date(current),
		set(at: string | Date) {
			current = new Date(at).getTime();
		},
	};
}

/** An error shaped like a Polar HTTP error (`statusCode`). */
export function polarError(statusCode: number, message = `HTTP ${statusCode}`) {
	return Object.assign(new Error(message), { statusCode });
}

export class MemoryWalletStore implements WalletStore {
	readonly records = new Map<string, WalletRecord>();

	/** Seed a wallet as if Polar had been read at `readAt`. */
	seed(accountId: string, balanceMc: number, readAt: Date): WalletRecord {
		const record = this.ensure(accountId);
		record.balanceMc = balanceMc;
		record.refreshedAt = readAt;
		return record;
	}

	get(accountId: string): Promise<WalletRecord | null> {
		const record = this.records.get(accountId);
		return Promise.resolve(record ? structuredClone(record) : null);
	}

	saveBalance(
		accountId: string,
		balanceMc: number,
		readAt: Date,
		countedBefore: Date
	): Promise<void> {
		const record = this.ensure(accountId);
		if (record.refreshedAt === null || record.refreshedAt <= readAt) {
			record.balanceMc = balanceMc;
			record.refreshedAt = readAt;
			record.outbox = record.outbox.filter(
				(charge) => charge.sentAt === null || charge.sentAt > countedBefore
			);
		}
		return Promise.resolve();
	}

	dropExpiredHolds(accountId: string, before: Date): Promise<void> {
		const record = this.records.get(accountId);
		if (record) {
			record.holds = record.holds.filter((hold) => hold.at >= before);
		}
		return Promise.resolve();
	}

	reserve(accountId: string, hold: Hold, freshSince: Date): Promise<boolean> {
		const record = this.records.get(accountId);
		if (!(record && maySpend(record, hold.amount, freshSince))) {
			return Promise.resolve(false);
		}
		record.holds.push({ ...hold });
		return Promise.resolve(true);
	}

	settle(
		accountId: string,
		holdId: string,
		charge: WalletCharge | null
	): Promise<void> {
		const record = this.records.get(accountId);
		if (record) {
			record.holds = record.holds.filter((hold) => hold.id !== holdId);
			if (charge && !hasCharge(record, charge.id)) {
				this.record(record, charge);
			}
		}
		return Promise.resolve();
	}

	debit(
		accountId: string,
		charge: WalletCharge,
		freshSince: Date
	): Promise<DebitOutcome> {
		const record = this.records.get(accountId);
		if (record && hasCharge(record, charge.id)) {
			return Promise.resolve("duplicate");
		}
		if (!(record && maySpend(record, charge.amount, freshSince))) {
			return Promise.resolve("refused");
		}
		this.record(record, charge);
		record.debitIds = [...record.debitIds, charge.id].slice(
			-WALLET_DEBIT_IDS_KEPT
		);
		return Promise.resolve("charged");
	}

	dueCharges(now: Date, limit: number): Promise<DueCharge[]> {
		const due: DueCharge[] = [];
		for (const record of this.records.values()) {
			for (const charge of record.outbox) {
				if (
					charge.sentAt === null &&
					(charge.nextAttemptAt === null || charge.nextAttemptAt <= now)
				) {
					due.push({ accountId: record.accountId, charge: { ...charge } });
				}
			}
		}
		due.sort((a, b) => a.charge.at.getTime() - b.charge.at.getTime());
		return Promise.resolve(due.slice(0, limit));
	}

	markSent(
		accountId: string,
		chargeIds: readonly string[],
		sentAt: Date
	): Promise<void> {
		for (const charge of this.records.get(accountId)?.outbox ?? []) {
			if (chargeIds.includes(charge.id)) {
				Object.assign(charge, {
					attempts: 0,
					lastError: null,
					nextAttemptAt: null,
					sentAt,
				});
			}
		}
		return Promise.resolve();
	}

	markFailed(
		accountId: string,
		chargeId: string,
		error: string,
		nextAttemptAt: Date
	): Promise<void> {
		for (const charge of this.records.get(accountId)?.outbox ?? []) {
			if (charge.id === chargeId) {
				charge.attempts += 1;
				charge.lastError = error;
				charge.nextAttemptAt = nextAttemptAt;
			}
		}
		return Promise.resolve();
	}

	dropCharge(accountId: string, chargeId: string): Promise<void> {
		const record = this.records.get(accountId);
		if (record) {
			record.outbox = record.outbox.filter((charge) => charge.id !== chargeId);
		}
		return Promise.resolve();
	}

	private ensure(accountId: string): WalletRecord {
		let record = this.records.get(accountId);
		if (!record) {
			record = {
				accountId,
				balanceMc: null,
				debitIds: [],
				holds: [],
				outbox: [],
				recent: [],
				refreshedAt: null,
			};
			this.records.set(accountId, record);
		}
		return record;
	}

	private record(record: WalletRecord, charge: WalletCharge): void {
		record.outbox.push(toOutboxCharge({ ...charge }));
		record.recent = [...record.recent, { ...charge }].slice(
			-WALLET_RECENT_CHARGES_KEPT
		);
	}
}

export class MemoryDailySpendStore implements DailySpendStore {
	readonly days = new Map<string, DailySpendRecord>();

	get(day: string): Promise<DailySpendRecord | null> {
		const record = this.days.get(day);
		return Promise.resolve(record ? structuredClone(record) : null);
	}

	reserve(day: string, hold: Hold, capMicroUsd: number): Promise<boolean> {
		const record = this.ensure(day);
		if (!fitsUnderCap(record, hold.amount, capMicroUsd)) {
			return Promise.resolve(false);
		}
		record.holds.push({ ...hold });
		return Promise.resolve(true);
	}

	settle(day: string, holdId: string, microUsd: number): Promise<void> {
		const record = this.ensure(day);
		record.holds = record.holds.filter((hold) => hold.id !== holdId);
		record.spentMicroUsd += microUsd;
		return Promise.resolve();
	}

	dropExpiredHolds(day: string, before: Date): Promise<void> {
		const record = this.days.get(day);
		if (record) {
			record.holds = record.holds.filter((hold) => hold.at >= before);
		}
		return Promise.resolve();
	}

	markAlerted(day: string, at: Date): Promise<boolean> {
		const record = this.ensure(day);
		if (record.alertedAt) {
			return Promise.resolve(false);
		}
		record.alertedAt = at;
		return Promise.resolve(true);
	}

	private ensure(day: string): DailySpendRecord {
		let record = this.days.get(day);
		if (!record) {
			record = { alertedAt: null, day, holds: [], spentMicroUsd: 0 };
			this.days.set(day, record);
		}
		return record;
	}
}

/**
 * Polar's credits meter in memory: credited minus consumed units per
 * customer; ingested events consume `metadata.credits` once per
 * `externalId` and manual credits grant once per external id, as Polar
 * documents.
 */
export class FakePolarCredits implements PolarCredits {
	readonly credited = new Map<string, number>();
	readonly consumed = new Map<string, number>();
	/** Every event of every ingest call, in order (resends included). */
	readonly ingestCalls: CreditUsageEvent[][] = [];
	/** Refunds of pack orders, by order id. */
	readonly refunds = new Map<string, PackRefund[]>();
	readonly refundCalls: {
		accountId: string;
		externalId: string;
		units: number;
	}[] = [];
	readBalanceCalls = 0;
	/** Thrown by every call while set (Polar down or rejecting). */
	failWith: Error | null = null;
	/** Thrown by ingest calls whose events include this external id. */
	rejectEventId: string | null = null;
	private readonly seenEvents = new Set<string>();
	private readonly seenCredits = new Set<string>();

	/** Units credited, as a paid pack would. */
	grant(accountId: string, units: number): void {
		this.credited.set(accountId, (this.credited.get(accountId) ?? 0) + units);
	}

	balanceOf(accountId: string): number {
		return (
			(this.credited.get(accountId) ?? 0) - (this.consumed.get(accountId) ?? 0)
		);
	}

	readBalance(accountId: string): Promise<PolarCreditsBalance> {
		this.readBalanceCalls += 1;
		if (this.failWith) {
			return Promise.reject(this.failWith);
		}
		return Promise.resolve({
			balance: this.balanceOf(accountId),
			consumedUnits: this.consumed.get(accountId) ?? 0,
			creditedUnits: this.credited.get(accountId) ?? 0,
		});
	}

	ingestCharges(events: readonly CreditUsageEvent[]): Promise<void> {
		this.ingestCalls.push([...events]);
		if (this.failWith) {
			return Promise.reject(this.failWith);
		}
		if (
			this.rejectEventId &&
			events.some((event) => event.externalId === this.rejectEventId)
		) {
			return Promise.reject(polarError(422, "invalid event"));
		}
		for (const event of events) {
			if (!this.seenEvents.has(event.externalId)) {
				this.seenEvents.add(event.externalId);
				const units = Number(event.metadata.credits);
				this.consumed.set(
					event.externalCustomerId,
					(this.consumed.get(event.externalCustomerId) ?? 0) + units
				);
			}
		}
		return Promise.resolve();
	}

	packRefunds(orderId: string): Promise<PackRefund[]> {
		return this.failWith
			? Promise.reject(this.failWith)
			: Promise.resolve(this.refunds.get(orderId) ?? []);
	}

	creditRefund(
		accountId: string,
		units: number,
		externalId: string
	): Promise<void> {
		this.refundCalls.push({ accountId, externalId, units });
		if (this.failWith) {
			return Promise.reject(this.failWith);
		}
		if (!this.seenCredits.has(externalId)) {
			this.seenCredits.add(externalId);
			this.grant(accountId, units);
		}
		return Promise.resolve();
	}
}

/**
 * Fixed numbers for the tests (the real ones are owner placeholders):
 * one answer holds $0.05 of provider cost, 10 credits at margin 2; the
 * site may spend $1 a day; 1000 input + 500 output tokens cost 3000 micro
 * dollars, 0.6 credits.
 */
export const TEST_CREDITS_CONFIG: CreditsConfig = {
	...CREDITS_CONFIG,
	addonCreditCosts: { "static-ip": { credits: 499, period: "month" } },
	aiDailyCapUsd: 1,
	aiMargin: 2,
	aiMaxCallCostUsd: 0.05,
	aiMaxOutputTokens: 1000,
	aiModelPrices: {
		"test-model": { inputUsdPerMillionTokens: 1, outputUsdPerMillionTokens: 4 },
	},
};
export const TEST_MODEL = "test-model";

/** `POLAR_PRODUCTS` with every credit pack on sale. */
export const TEST_PACK_PRODUCTS: Readonly<Record<string, string>> = {
	"credits-pack-1000": "product-1000",
	"credits-pack-2500": "product-2500",
	"credits-pack-5000": "product-5000",
};

export interface TestCreditsOptions
	extends Pick<CreditsServicesOptions, "checkouts" | "products" | "topUps"> {
	billingEnabled?: boolean;
	config?: CreditsConfig;
	/** Null: no Polar credits port configured. */
	polar?: FakePolarCredits | null;
	start?: string;
	/** Accounts with an unpaid invoice. */
	unpaid?: ReadonlySet<string>;
}

/** The credits services on in-memory stores, a fake Polar and a hand clock. */
export function createTestCredits(options: TestCreditsOptions = {}) {
	const clock = testClock(options.start ?? "2026-12-01T10:00:00.000Z");
	const polar =
		options.polar === undefined ? new FakePolarCredits() : options.polar;
	const store = new MemoryWalletStore();
	const autoTopUps = new MemoryAutoTopUpStore();
	const dailySpend = new MemoryDailySpendStore();
	const alerts: OpsEvent[] = [];
	const lease = { held: true };
	const credits = createCreditsServices({
		alert: (event) => {
			alerts.push(event);
			return Promise.resolve();
		},
		autoTopUps,
		billingEnabled: options.billingEnabled ?? true,
		checkouts: options.checkouts,
		config: options.config ?? TEST_CREDITS_CONFIG,
		dailySpend,
		invoices: {
			hasOpen: (accountId) =>
				Promise.resolve(options.unpaid?.has(accountId) ?? false),
			hasOpenPastDue: () => Promise.resolve(false),
			open: () => Promise.resolve(),
			openPastDue: () => Promise.resolve([]),
			settleOrder: () => Promise.resolve(0),
			settlePastDue: () => Promise.resolve(0),
		},
		lease: {
			acquire: () => Promise.resolve(lease.held),
			release: () => Promise.resolve(),
		},
		now: clock.now,
		polar,
		products: options.products,
		store,
		successUrl: "https://alchemy.test/account/wallet?credits=added",
		topUps: options.topUps,
	});
	return {
		alerts,
		autoTopUps,
		clock,
		credits,
		dailySpend,
		lease,
		polar,
		store,
	};
}
