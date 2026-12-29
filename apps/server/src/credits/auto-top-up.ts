import { randomUUID } from "node:crypto";

import { creditsMonth, creditsToMillicredits } from "@alchemy/shared/credits";
import type {
	CreditPack,
	CreditsConfig,
} from "@alchemy/shared/credits-config";
import type {
	AutoTopUpDto,
	AutoTopUpInput,
} from "@alchemy/shared/credits-top-up";

import type { UnpaidInvoicePort } from "../billing/account-unpaid";
import { createLogger, errorMessage } from "../lib/logger";
import type {
	AutoTopUpRecord,
	AutoTopUpStore,
	TopUpAttempt,
} from "./auto-top-up-store";
import {
	autoTopUpCapTooLow,
	autoTopUpConsentRequired,
	autoTopUpUnavailable,
	creditPackUnavailable,
} from "./errors";
import type { PolarTopUps } from "./polar-credits";
import { spendableMc, type WalletStore } from "./wallet-store";

const log = createLogger("credits.auto-top-up");

/**
 * No second top-up this soon after a paid one: Polar may count the new
 * credits on the meter a little later than it takes the money.
 */
export const TOP_UP_COOLDOWN_MS = 10 * 60_000;
/** A top-up unfinished after this (lost answer, restart) is taken up again. */
export const TOP_UP_RESUME_AFTER_MS = 2 * 60_000;
/**
 * A top-up due again this soon first checks that the last one added credits.
 * Later than this a meter reset can hide what it added.
 */
export const TOP_UP_CREDITED_CHECK_MS = 24 * 60 * 60_000;

export interface AutoTopUpOptions {
	config: Pick<CreditsConfig, "autoTopUpDefaults" | "packs">;
	/** Credits Polar ever credited to the account, read now. */
	creditedUnits: (accountId: string) => Promise<number>;
	invoices: UnpaidInvoicePort;
	now?: () => Date;
	/** The packs on sale here. */
	offered: () => readonly CreditPack[];
	/** Read the wallet's balance from Polar again. */
	refreshWallet: (accountId: string) => Promise<unknown>;
	store: AutoTopUpStore;
	/** Null: this site offers no auto top-up, and nothing is ever charged. */
	topUps: PolarTopUps | null;
	wallets: Pick<WalletStore, "get">;
}

/**
 * Auto top-up: buys one credit pack on the customer's saved payment method
 * when the balance falls below their threshold. Off until the customer
 * turns it on and agrees to it. The store lets one top-up run per account
 * and counts it against the monthly cap before Polar is asked for money; an
 * unclear answer keeps it running and is settled later on the same Polar
 * order, so it is never paid twice.
 */
export class AutoTopUp {
	private readonly now: () => Date;
	private readonly options: AutoTopUpOptions;

	constructor(options: AutoTopUpOptions) {
		this.now = options.now ?? (() => new Date());
		this.options = options;
	}

	get available(): boolean {
		return this.options.topUps !== null && this.options.offered().length > 0;
	}

	async view(accountId: string): Promise<AutoTopUpDto> {
		const record = await this.options.store.get(accountId);
		const { autoTopUpDefaults: defaults } = this.options.config;
		const thisMonth = record?.month === creditsMonth(this.now());
		return {
			available: this.available,
			enabled: record?.enabled ?? false,
			lastTopUpAt: record?.lastTopUpAt?.toISOString() ?? null,
			monthlyCapCents: record?.monthlyCapCents ?? defaults.monthlyCapCents,
			packId: record?.packId ?? defaults.packId,
			pausedReason: record?.pausedReason ?? null,
			spentCents: record && thisMonth ? record.spentCents : 0,
			thresholdCredits: record?.thresholdCredits ?? defaults.thresholdCredits,
		};
	}

	/**
	 * Save the settings. Turning it on needs the customer's consent in the
	 * same request; turning it off always works and ends the consent.
	 */
	async save(accountId: string, input: AutoTopUpInput): Promise<AutoTopUpDto> {
		if (input.enabled) {
			this.assertCanEnable(input);
		}
		await this.options.store.saveSettings(accountId, {
			consentAt: input.enabled ? this.now() : null,
			enabled: input.enabled,
			monthlyCapCents: input.monthlyCapCents,
			packId: input.packId,
			thresholdCredits: input.thresholdCredits,
		});
		if (input.enabled) {
			this.start(accountId);
		}
		return await this.view(accountId);
	}

	/** {@link check} in the background; a failure is logged, never thrown. */
	start(accountId: string): void {
		this.check(accountId).catch((error) =>
			log.error("auto top-up failed", {
				accountId,
				error: errorMessage(error),
			})
		);
	}

	/**
	 * Top the account up when it is due, or finish a top-up that was left
	 * open. Called after each balance read from Polar.
	 */
	async check(accountId: string): Promise<void> {
		const { topUps } = this.options;
		if (!topUps) {
			return;
		}
		const record = await this.options.store.get(accountId);
		if (!record) {
			return;
		}
		if (record.attempt) {
			await this.resume(topUps, record, record.attempt);
			return;
		}
		const pack = await this.duePack(record);
		if (!(pack && record.consentAt)) {
			return;
		}
		const now = this.now();
		const month = creditsMonth(now);
		const spent = record.month === month ? record.spentCents : 0;
		if (spent + pack.priceCents > record.monthlyCapCents) {
			return;
		}
		const creditedUnits = await this.options.creditedUnits(accountId);
		if (this.lastAddedNothing(record, creditedUnits, now)) {
			await this.options.store.pause(accountId, "pack_problem", now);
			log.error("a paid auto top-up added no credits: check the pack product", {
				accountId,
				packId: record.packId,
			});
			return;
		}
		const attempt: TopUpAttempt = {
			consentAt: record.consentAt,
			creditedUnits,
			id: randomUUID(),
			orderId: null,
			packId: pack.id,
			priceCents: pack.priceCents,
			startedAt: now,
		};
		if (
			await this.options.store.claim(
				record,
				attempt,
				month,
				spent + pack.priceCents
			)
		) {
			await this.run(topUps, accountId, attempt);
		}
	}

	/**
	 * Credits were paid back up to `refundedAt`: buy nothing more until the
	 * customer agrees again. Otherwise the lower balance would charge them
	 * right after their refund.
	 */
	async pauseForRefund(accountId: string, refundedAt: Date): Promise<void> {
		await this.options.store.pause(accountId, "payment_refunded", refundedAt);
	}

	private assertCanEnable(input: AutoTopUpInput): void {
		if (!this.available) {
			throw autoTopUpUnavailable();
		}
		const pack = this.options
			.offered()
			.find((offer) => offer.id === input.packId);
		if (!pack) {
			throw creditPackUnavailable();
		}
		if (input.consent !== true) {
			throw autoTopUpConsentRequired();
		}
		if (input.monthlyCapCents < pack.priceCents) {
			throw autoTopUpCapTooLow();
		}
	}

	/** The pack to buy now, or null when no top-up is due. */
	private async duePack(record: AutoTopUpRecord): Promise<CreditPack | null> {
		if (!(record.enabled && record.consentAt) || record.pausedReason) {
			return null;
		}
		const last = record.lastTopUpAt?.getTime();
		if (
			last !== undefined &&
			this.now().getTime() - last < TOP_UP_COOLDOWN_MS
		) {
			return null;
		}
		const wallet = await this.options.wallets.get(record.accountId);
		// Holds of running answers are not spent yet, so they buy nothing.
		const balance = wallet && spendableMc({ ...wallet, holds: [] });
		if (
			balance === null ||
			balance >= creditsToMillicredits(record.thresholdCredits)
		) {
			return null;
		}
		if (await this.options.invoices.hasOpen(record.accountId)) {
			return null;
		}
		return (
			this.options.offered().find((offer) => offer.id === record.packId) ?? null
		);
	}

	/** Whether the last top-up was paid but its credits never came. */
	private lastAddedNothing(
		record: AutoTopUpRecord,
		creditedUnits: number,
		now: Date
	): boolean {
		return (
			record.lastTopUpAt !== null &&
			record.creditedBefore !== null &&
			now.getTime() - record.lastTopUpAt.getTime() < TOP_UP_CREDITED_CHECK_MS &&
			creditedUnits <= record.creditedBefore
		);
	}

	/** Finish a top-up whose process stopped or whose answer got lost. */
	private async resume(
		topUps: PolarTopUps,
		record: AutoTopUpRecord,
		left: TopUpAttempt
	): Promise<void> {
		const now = this.now();
		if (now.getTime() - left.startedAt.getTime() < TOP_UP_RESUME_AFTER_MS) {
			return;
		}
		const { accountId } = record;
		if (!(await this.options.store.takeOver(accountId, left, now))) {
			return;
		}
		const attempt = { ...left, startedAt: now };
		const state = attempt.orderId
			? await topUps.orderState(attempt.orderId)
			: "draft";
		if (state === "paid") {
			await this.paid(accountId, attempt);
			return;
		}
		if (state === "pending") {
			return;
		}
		const agreed =
			record.enabled &&
			record.pausedReason === null &&
			record.consentAt?.getTime() === attempt.consentAt.getTime();
		if (state === "void" || !agreed) {
			// Nothing was charged, and an unpaid draft never charges by itself.
			await this.options.store.release(accountId, attempt, null);
			return;
		}
		await this.run(topUps, accountId, attempt);
	}

	/** Create the draft order when there is none yet, then charge it. */
	private async run(
		topUps: PolarTopUps,
		accountId: string,
		attempt: TopUpAttempt
	): Promise<void> {
		const { store } = this.options;
		try {
			let { orderId } = attempt;
			if (!orderId) {
				const order = await topUps.createOrder({
					accountId,
					attemptId: attempt.id,
					packId: attempt.packId,
					priceCents: attempt.priceCents,
				});
				if (order.status === "refused") {
					await this.refused(accountId, attempt, order.reason);
					return;
				}
				if (!(await store.saveOrder(accountId, attempt, order.orderId))) {
					// Turned off or paused meanwhile: the draft stays unpaid.
					await store.release(accountId, attempt, null);
					return;
				}
				({ orderId } = order);
			}
			const charge = await topUps.chargeOrder(orderId);
			if (charge.status === "paid") {
				await this.paid(accountId, attempt);
			} else if (charge.status === "refused") {
				await this.refused(accountId, attempt, charge.reason);
			}
		} catch (error) {
			// Unclear whether it was paid: keep it open and look again later.
			log.warn("auto top-up has no clear answer yet", {
				accountId,
				attemptId: attempt.id,
				error: errorMessage(error),
			});
		}
	}

	private async paid(accountId: string, attempt: TopUpAttempt): Promise<void> {
		if (await this.options.store.markPaid(accountId, attempt, this.now())) {
			log.info("auto top-up paid", { accountId, packId: attempt.packId });
		}
		await this.options.refreshWallet(accountId);
	}

	private async refused(
		accountId: string,
		attempt: TopUpAttempt,
		reason: NonNullable<AutoTopUpRecord["pausedReason"]>
	): Promise<void> {
		await this.options.store.release(accountId, attempt, reason);
		log.warn("auto top-up refused and paused", { accountId, reason });
	}
}
