import {
	CREDITS_METER_PROPERTY,
	CREDITS_USAGE_EVENT_NAME,
	millicreditsToCredits,
} from "@alchemy/shared/credits";

import { MAX_REJECTED_ATTEMPTS, usageBackoffMs } from "../billing/polar-report";
import { createLogger, errorMessage } from "../lib/logger";
import type { OpsEvent } from "../services/platform-watchdog";
import type { LoopSource } from "../types";
import type { CreditUsageEvent, PolarCredits } from "./polar-credits";
import type { DueCharge, WalletStore } from "./wallet-store";

const log = createLogger("credits.outbox");

export const CREDITS_OUTBOX_TICK_MS = 30_000;
/** `platform_locks` lease: one API instance sends credit charges at a time. */
export const CREDITS_OUTBOX_LOCK = "credits_outbox";
export const CREDITS_OUTBOX_LEASE_MS = 5 * 60_000;
/** Charges per `events.ingest` call. */
export const CREDITS_OUTBOX_BATCH = 200;

/**
 * Polar refused the events themselves (400 bad request, 422 validation),
 * so resending the same payload cannot help. Every other failure (no
 * answer, 5xx, 429 busy, 401 or 403 from a wrong token or setting) says
 * nothing about the charge: it is retried after the backoff and never
 * written off.
 */
export function isPayloadRejection(error: unknown): boolean {
	const status = (error as { statusCode?: unknown } | null)?.statusCode;
	return status === 400 || status === 422;
}

/** The platform-wide lease guarding the outbox (a fake in unit tests). */
export interface OutboxLease {
	acquire: (now: Date) => Promise<boolean>;
	release: () => Promise<void>;
}

export interface CreditsOutboxOptions {
	alert: (event: OpsEvent) => Promise<void>;
	lease: OutboxLease;
	polar: PolarCredits;
	store: WalletStore;
}

/**
 * The Polar usage event of a charge. Its id is the charge id, so every
 * resend after an unclear failure is skipped by Polar as a duplicate.
 */
export function creditUsageEvent({
	accountId,
	charge,
}: DueCharge): CreditUsageEvent {
	return {
		externalCustomerId: accountId,
		externalId: charge.id,
		metadata: {
			[CREDITS_METER_PROPERTY]: millicreditsToCredits(charge.amount),
			kind: charge.kind,
			...(charge.serverId ? { serverId: charge.serverId } : {}),
		},
		name: CREDITS_USAGE_EVENT_NAME,
		timestamp: charge.at,
	};
}

/**
 * Usage outbox of the credits wallet, the pattern of `billing/usage.ts`:
 * every settled charge waits in its wallet's outbox until Polar
 * acknowledged its event; a failure backs off (5 min doubling, at most
 * 6 h); a charge Polar rejects on its own `MAX_REJECTED_ATTEMPTS` times is
 * dead-lettered (written off, logged, operators alerted), so no charge is
 * lost while Polar is down and none is sent twice.
 */
export class CreditsOutbox implements LoopSource {
	readonly intervalMs = CREDITS_OUTBOX_TICK_MS;
	lastTickAt: Date | null = null;
	private readonly options: CreditsOutboxOptions;
	private running = false;
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(options: CreditsOutboxOptions) {
		this.options = options;
	}

	start(): void {
		if (this.timer) {
			return;
		}
		this.timer = setInterval(() => {
			this.tick().catch((error) =>
				log.error("credits outbox tick failed", { error: errorMessage(error) })
			);
		}, this.intervalMs);
		this.timer.unref?.();
	}

	async stop(): Promise<void> {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		await this.options.lease.release().catch(() => undefined);
	}

	/** Send every due charge under the lease. Returns how many Polar acknowledged. */
	async tick(now = new Date()): Promise<number> {
		if (this.running) {
			return 0;
		}
		this.running = true;
		try {
			// The loop is alive also when another instance holds the lease.
			this.lastTickAt = now;
			if (!(await this.options.lease.acquire(now))) {
				return 0;
			}
			return await this.drain(now);
		} finally {
			this.running = false;
		}
	}

	private async drain(now: Date): Promise<number> {
		let sent = 0;
		for (;;) {
			const due = await this.options.store.dueCharges(
				now,
				CREDITS_OUTBOX_BATCH
			);
			if (due.length === 0) {
				return sent;
			}
			const result = await this.sendBatch(due, now);
			sent += result.sent;
			if (result.stop || due.length < CREDITS_OUTBOX_BATCH) {
				return sent;
			}
		}
	}

	/** One ingest call; a batch Polar rejects is resent charge by charge to find the bad one. */
	private async sendBatch(
		due: DueCharge[],
		now: Date
	): Promise<{ sent: number; stop: boolean }> {
		try {
			await this.options.polar.ingestCharges(due.map(creditUsageEvent));
			await this.markSent(due, now);
			return { sent: due.length, stop: false };
		} catch (error) {
			const rejected = isPayloadRejection(error);
			if (!rejected) {
				log.warn("polar credits ingest failed", {
					charges: due.length,
					error: errorMessage(error),
				});
			}
			if (!rejected || due.length === 1) {
				await this.markFailed(due, error, now);
				// Polar unreachable: stop and retry after the backoff.
				return { sent: 0, stop: !rejected };
			}
		}
		let sent = 0;
		for (const charge of due) {
			try {
				await this.options.polar.ingestCharges([creditUsageEvent(charge)]);
				await this.markSent([charge], now);
				sent += 1;
			} catch (error) {
				await this.markFailed([charge], error, now);
				if (!isPayloadRejection(error)) {
					return { sent, stop: true };
				}
			}
		}
		return { sent, stop: false };
	}

	private async markSent(due: DueCharge[], now: Date): Promise<void> {
		const byAccount = new Map<string, string[]>();
		for (const { accountId, charge } of due) {
			byAccount.set(accountId, [
				...(byAccount.get(accountId) ?? []),
				charge.id,
			]);
		}
		for (const [accountId, ids] of byAccount) {
			await this.options.store.markSent(accountId, ids, now);
		}
	}

	/** Back off, or dead-letter a charge Polar keeps rejecting on its own. */
	private async markFailed(
		due: DueCharge[],
		error: unknown,
		now: Date
	): Promise<void> {
		const message = errorMessage(error).slice(0, 500);
		const rejectedAlone = due.length === 1 && isPayloadRejection(error);
		for (const { accountId, charge } of due) {
			const attempts = charge.attempts + 1;
			if (rejectedAlone && attempts >= MAX_REJECTED_ATTEMPTS) {
				await this.deadLetter({ accountId, charge }, message);
				continue;
			}
			await this.options.store.markFailed(
				accountId,
				charge.id,
				message,
				new Date(now.getTime() + usageBackoffMs(charge.attempts))
			);
		}
	}

	private async deadLetter(
		{ accountId, charge }: DueCharge,
		message: string
	): Promise<void> {
		log.error("credit charge dead-lettered after repeated rejections", {
			accountId,
			chargeId: charge.id,
			credits: millicreditsToCredits(charge.amount),
			error: message,
		});
		await this.options.store.dropCharge(accountId, charge.id);
		await this.options
			.alert({
				key: `credit_charge_dead_letter:${charge.id}`,
				message: `Polar rejected the credit charge ${charge.id} (${millicreditsToCredits(charge.amount)} credits, account ${accountId}) ${MAX_REJECTED_ATTEMPTS} times: ${message}. It was written off; charge it by hand if it was real.`,
				title: "Credit charge written off",
			})
			.catch((error) =>
				log.warn("dead letter alert failed", { error: errorMessage(error) })
			);
	}
}
