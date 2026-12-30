import {
	millicreditsToCredits,
	type WalletChargeDto,
	type WalletChargeKind,
} from "@alchemy/shared/credits";

import { type Hold, totalAmount } from "./holds";

/**
 * The reservation and cache document of one wallet, and the port of its
 * store. It is a cache and an in-flight guard, never a ledger: Polar holds
 * the balance, and every refresh replaces `balanceMc` with Polar's number.
 *
 * Spendable = cached Polar balance - open holds - charges Polar has not
 * counted yet. Each method that can spend is one conditional write, so
 * concurrent callers can never take more than the spendable amount.
 * Amounts are millicredits.
 */

/** One charge (a settled AI answer, a credit-paid add-on month). */
export interface WalletCharge {
	/** Millicredits. */
	amount: number;
	at: Date;
	/** Deterministic, also the Polar event's `external_id`. */
	id: string;
	kind: WalletChargeKind;
	label: string;
	serverId: string | null;
}

/** A charge in the usage outbox: kept until Polar's balance includes it. */
export interface OutboxCharge extends WalletCharge {
	/** Failed ingest attempts since the last success. */
	attempts: number;
	lastError: string | null;
	/** No ingest before this (backoff); null when due. */
	nextAttemptAt: Date | null;
	/** When Polar acknowledged the event; null while it is still to be sent. */
	sentAt: Date | null;
}

export interface WalletRecord {
	accountId: string;
	/** Polar's balance as last read, in millicredits; null before the first read. */
	balanceMc: number | null;
	/** Ids of the latest direct debits (`WALLET_DEBIT_IDS_KEPT`, newest last), for idempotency. */
	debitIds: string[];
	holds: Hold[];
	outbox: OutboxCharge[];
	/** The latest charges, for people to read (newest last, capped). */
	recent: WalletCharge[];
	/** When `balanceMc` was read from Polar; null before the first read. */
	refreshedAt: Date | null;
}

/** An outbox charge with its wallet, as the outbox loop drains them. */
export interface DueCharge {
	accountId: string;
	charge: OutboxCharge;
}

export type DebitOutcome = "charged" | "duplicate" | "refused";

export interface WalletStore {
	/**
	 * Record `charge` without a hold when the wallet may spend its amount
	 * ({@link maySpend}), unless a charge with its id is already recorded,
	 * and keep its id in `debitIds`.
	 */
	debit: (
		accountId: string,
		charge: WalletCharge,
		freshSince: Date
	) => Promise<DebitOutcome>;
	/** Remove a charge Polar keeps rejecting from the outbox (written off). */
	dropCharge: (accountId: string, chargeId: string) => Promise<void>;
	/** Drop holds that started before `before` (spends of a process that died). */
	dropExpiredHolds: (accountId: string, before: Date) => Promise<void>;
	/** Outbox charges not sent yet whose backoff is over, oldest first. */
	dueCharges: (now: Date, limit: number) => Promise<DueCharge[]>;
	get: (accountId: string) => Promise<WalletRecord | null>;
	/** Count one more failed ingest of a charge and set its next attempt. */
	markFailed: (
		accountId: string,
		chargeId: string,
		error: string,
		nextAttemptAt: Date
	) => Promise<void>;
	/** Polar acknowledged these charges at `sentAt`. */
	markSent: (
		accountId: string,
		chargeIds: readonly string[],
		sentAt: Date
	) => Promise<void>;
	/** Add `hold` when the wallet may spend its amount ({@link maySpend}). */
	reserve: (
		accountId: string,
		hold: Hold,
		freshSince: Date
	) => Promise<boolean>;
	/**
	 * Replace the cached balance with Polar's number read at `readAt`
	 * (ignored only when a strictly later read is already stored), and drop sent charges
	 * acknowledged before `countedBefore`, which Polar's number includes.
	 * Creates the wallet on its first read.
	 */
	saveBalance: (
		accountId: string,
		balanceMc: number,
		readAt: Date,
		countedBefore: Date
	) => Promise<void>;
	/**
	 * Remove hold `holdId` and, in the same write, record `charge` in the
	 * outbox and the recent list unless its id is already recorded. A null
	 * charge only releases the hold.
	 */
	settle: (
		accountId: string,
		holdId: string,
		charge: WalletCharge | null
	) => Promise<void>;
}

/** The latest charges for people to read, newest first. */
export function latestCharges(
	record: Pick<WalletRecord, "outbox" | "recent">,
	limit: number
): WalletChargeDto[] {
	const pending = new Set(
		record.outbox
			.filter((charge) => charge.sentAt === null)
			.map((charge) => charge.id)
	);
	return record.recent
		.slice(-limit)
		.reverse()
		.map((charge) => ({
			at: charge.at.toISOString(),
			credits: millicreditsToCredits(charge.amount),
			id: charge.id,
			kind: charge.kind,
			label: charge.label,
			pending: pending.has(charge.id),
			serverId: charge.serverId,
		}));
}

/** Millicredits the wallet may still spend (null before the first Polar read). */
export function spendableMc(
	record: Pick<WalletRecord, "balanceMc" | "holds" | "outbox">
): number | null {
	if (record.balanceMc === null) {
		return null;
	}
	return (
		record.balanceMc - totalAmount(record.holds) - totalAmount(record.outbox)
	);
}

/**
 * The spend rule every store applies in one conditional write: the cached
 * balance was read at or after `freshSince`, Polar's balance is above zero
 * (a negative balance blocks until it is paid), and the spendable amount
 * covers `amount`.
 */
export function maySpend(
	record: WalletRecord,
	amount: number,
	freshSince: Date
): boolean {
	const spendable = spendableMc(record);
	return (
		record.refreshedAt !== null &&
		record.refreshedAt.getTime() >= freshSince.getTime() &&
		record.balanceMc !== null &&
		record.balanceMc > 0 &&
		spendable !== null &&
		spendable >= amount
	);
}

/** Whether a charge with this id is already recorded on the wallet. */
export function hasCharge(record: WalletRecord, chargeId: string): boolean {
	return (
		record.debitIds.includes(chargeId) ||
		record.outbox.some((charge) => charge.id === chargeId) ||
		record.recent.some((charge) => charge.id === chargeId)
	);
}

/** A new outbox entry for a charge (due now). */
export function toOutboxCharge(charge: WalletCharge): OutboxCharge {
	return {
		...charge,
		attempts: 0,
		lastError: null,
		nextAttemptAt: null,
		sentAt: null,
	};
}
