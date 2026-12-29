import { randomUUID } from "node:crypto";

import {
	millicreditsToCredits,
	WALLET_REFRESH_AFTER_MS,
	WALLET_STALE_AFTER_MS,
	type WalletChargesResponse,
	type WalletDto,
	type WalletState,
} from "@alchemy/shared/credits";

import type { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { creditsEmpty, creditsUnavailable } from "./errors";
import { holdsExpireBefore, liveHolds, totalAmount } from "./holds";
import type { PolarCredits } from "./polar-credits";
import {
	type DebitOutcome,
	spendableMc,
	type WalletCharge,
	type WalletRecord,
	type WalletStore,
} from "./wallet-store";

const log = createLogger("credits.wallet");

/**
 * Sent charges stay counted against the spendable amount until a Polar
 * read that started this long after Polar acknowledged them, so a charge
 * Polar has accepted but not yet applied to the meter is never forgotten.
 */
export const POLAR_COUNT_LAG_MS = 2 * 60_000;

export interface CreditsWalletOptions {
	/** Millicredits one AI answer holds (shown on the wallet). */
	aiHoldMc: number;
	/** False with `BILLING_MODE=disabled`: nothing is charged, Polar is never called. */
	billingEnabled: boolean;
	now?: () => Date;
	/** Called after each balance read from Polar (auto top-up). Must not throw. */
	onBalanceRead?: (accountId: string) => void;
	/** Polar's credits port; null when none is configured (every paid spend is refused). */
	polar: PolarCredits | null;
	store: WalletStore;
}

/** Polar's balance (credits, may be fractional) in whole millicredits, rounded down. */
export function balanceToMillicredits(balance: number): number {
	return Math.floor(balance * 1000 + 1e-9);
}

/**
 * The credits wallet of every account: Polar's balance as a cache, holds
 * for running AI answers, and charges until Polar counts them. Polar is the
 * source of truth: a refresh replaces the cached balance with its number.
 */
export class CreditsWallet {
	readonly billingEnabled: boolean;
	private readonly aiHoldMc: number;
	private readonly now: () => Date;
	private readonly onBalanceRead: ((accountId: string) => void) | undefined;
	private readonly polar: PolarCredits | null;
	private readonly store: WalletStore;
	/** One Polar read per account at a time. */
	private readonly reads = new Map<string, Promise<boolean>>();

	constructor(options: CreditsWalletOptions) {
		this.aiHoldMc = options.aiHoldMc;
		this.billingEnabled = options.billingEnabled;
		this.now = options.now ?? (() => new Date());
		this.onBalanceRead = options.onBalanceRead;
		this.polar = options.polar;
		this.store = options.store;
	}

	/**
	 * Read Polar's balance and replace the cached one. False when Polar
	 * could not be read (the cache stays as it was).
	 */
	refresh(accountId: string): Promise<boolean> {
		const running = this.reads.get(accountId);
		if (running) {
			return running;
		}
		const read = this.readPolar(accountId).finally(() =>
			this.reads.delete(accountId)
		);
		this.reads.set(accountId, read);
		return read;
	}

	/**
	 * Store a balance Polar sent (customer state in a webhook) as if it was
	 * read at `readAt`.
	 */
	async recordPolarBalance(
		accountId: string,
		balance: number,
		readAt: Date
	): Promise<void> {
		await this.store.saveBalance(
			accountId,
			balanceToMillicredits(balance),
			readAt,
			new Date(readAt.getTime() - POLAR_COUNT_LAG_MS)
		);
	}

	/**
	 * Hold `amountMc` for a spend that is about to start. Throws
	 * `credits_empty` or `credits_unavailable` when the wallet may not spend
	 * it. Only call with billing on.
	 */
	async reserve(accountId: string, amountMc: number): Promise<string> {
		this.requireConnected();
		await this.refreshWhenOld(accountId);
		const now = this.now();
		await this.store.dropExpiredHolds(accountId, holdsExpireBefore(now));
		const holdId = randomUUID();
		if (
			await this.store.reserve(
				accountId,
				{ amount: amountMc, at: now, id: holdId },
				this.freshSince(now)
			)
		) {
			return holdId;
		}
		throw await this.refusal(accountId, amountMc);
	}

	/** End a hold: record `charge` (its real cost), or only release it when null. */
	async settle(
		accountId: string,
		holdId: string,
		charge: WalletCharge | null
	): Promise<void> {
		await this.store.settle(
			accountId,
			holdId,
			charge && charge.amount > 0 ? charge : null
		);
	}

	/**
	 * Charge right away (no running spend): a credit-paid add-on month or a
	 * purchase. A charge id seen before is not charged again ("duplicate").
	 * Throws `credits_empty` or `credits_unavailable` when refused.
	 */
	async debit(
		accountId: string,
		charge: WalletCharge
	): Promise<Exclude<DebitOutcome, "refused">> {
		this.requireConnected();
		await this.refreshWhenOld(accountId);
		const outcome = await this.store.debit(
			accountId,
			charge,
			this.freshSince(this.now())
		);
		if (outcome === "refused") {
			throw await this.refusal(accountId, charge.amount);
		}
		return outcome;
	}

	/**
	 * Give whole credits back through Polar's manual credit with
	 * `externalId` (Polar grants once per id), then read the new balance.
	 */
	async refund(
		accountId: string,
		credits: number,
		externalId: string
	): Promise<void> {
		await this.requireConnected().creditRefund(accountId, credits, externalId);
		await this.refresh(accountId);
	}

	/** The wallet as the panel and agents see it. */
	async view(accountId: string): Promise<WalletDto> {
		const aiHoldCredits = millicreditsToCredits(this.aiHoldMc);
		if (!this.billingEnabled) {
			return {
				aiHoldCredits,
				balanceCredits: null,
				billingEnabled: false,
				heldCredits: 0,
				owedCredits: 0,
				pendingCredits: 0,
				refreshedAt: null,
				spendableCredits: null,
				state: "off",
			};
		}
		if (this.polar) {
			await this.refreshWhenOld(accountId);
		}
		const record = await this.store.get(accountId);
		const now = this.now();
		const holds = liveHolds(record?.holds ?? [], now);
		const spendable = record ? spendableMc({ ...record, holds }) : null;
		const balance = record?.balanceMc ?? null;
		const state = this.stateOf(record, spendable, now);
		return {
			aiHoldCredits,
			balanceCredits: balance === null ? null : millicreditsToCredits(balance),
			billingEnabled: true,
			heldCredits: millicreditsToCredits(totalAmount(holds)),
			owedCredits:
				balance !== null && balance < 0 ? millicreditsToCredits(-balance) : 0,
			pendingCredits: millicreditsToCredits(totalAmount(record?.outbox ?? [])),
			refreshedAt: record?.refreshedAt?.toISOString() ?? null,
			spendableCredits:
				state === "unavailable" || spendable === null
					? null
					: millicreditsToCredits(Math.max(0, spendable)),
			state,
		};
	}

	/** The latest charges, newest first. */
	async recentCharges(
		accountId: string,
		limit: number
	): Promise<WalletChargesResponse> {
		if (!this.billingEnabled) {
			return { charges: [] };
		}
		const record = await this.store.get(accountId);
		if (!record) {
			return { charges: [] };
		}
		const pending = new Set(
			record.outbox
				.filter((charge) => charge.sentAt === null)
				.map((charge) => charge.id)
		);
		return {
			charges: record.recent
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
				})),
		};
	}

	private stateOf(
		record: WalletRecord | null,
		spendable: number | null,
		now: Date
	): WalletState {
		const balance = this.polar ? this.trustedBalance(record, now) : null;
		if (balance === null) {
			return "unavailable";
		}
		if (balance < 0) {
			return "owed";
		}
		return balance > 0 && spendable !== null && spendable >= this.aiHoldMc
			? "ok"
			: "empty";
	}

	/** The cached balance when it is fresh enough to spend on; null otherwise. */
	private trustedBalance(
		record: WalletRecord | null,
		now: Date
	): number | null {
		if (
			!record?.refreshedAt ||
			record.balanceMc === null ||
			record.refreshedAt.getTime() < this.freshSince(now).getTime()
		) {
			return null;
		}
		return record.balanceMc;
	}

	/** The Polar port, or `credits_unavailable` (billing off or no port: fail closed). */
	private requireConnected(): PolarCredits {
		if (!(this.billingEnabled && this.polar)) {
			throw creditsUnavailable();
		}
		return this.polar;
	}

	private freshSince(now: Date): Date {
		return new Date(now.getTime() - WALLET_STALE_AFTER_MS);
	}

	/** Read Polar again when the cache is missing or older than a minute. */
	private async refreshWhenOld(accountId: string): Promise<void> {
		const record = await this.store.get(accountId);
		const refreshedAt = record?.refreshedAt?.getTime() ?? null;
		if (
			refreshedAt === null ||
			this.now().getTime() - refreshedAt >= WALLET_REFRESH_AFTER_MS
		) {
			await this.refresh(accountId);
		}
	}

	private async readPolar(accountId: string): Promise<boolean> {
		if (!this.polar) {
			return false;
		}
		const startedAt = this.now();
		try {
			const read = await this.polar.readBalance(accountId);
			await this.store.saveBalance(
				accountId,
				balanceToMillicredits(read.balance),
				startedAt,
				new Date(startedAt.getTime() - POLAR_COUNT_LAG_MS)
			);
			this.onBalanceRead?.(accountId);
			return true;
		} catch (error) {
			log.warn("polar credits balance read failed", {
				accountId,
				error: errorMessage(error),
			});
			return false;
		}
	}

	/** Why the wallet refused to spend `amountMc` (from the stored record). */
	private async refusal(
		accountId: string,
		amountMc: number
	): Promise<ApiHttpError> {
		const record = await this.store.get(accountId);
		const balance = this.trustedBalance(record, this.now());
		if (record === null || balance === null) {
			return creditsUnavailable();
		}
		const spendable = balance > 0 ? (spendableMc(record) ?? 0) : 0;
		return creditsEmpty({
			neededCredits: millicreditsToCredits(amountMc),
			owedCredits: balance < 0 ? millicreditsToCredits(-balance) : 0,
			spendableCredits: millicreditsToCredits(Math.max(0, spendable)),
		});
	}
}
