import { randomUUID } from "node:crypto";

import {
	microUsdToMillicredits,
	nextUtcMidnight,
	usdToMicroUsd,
	utcDay,
} from "@alchemy/shared/credits";
import type { CreditsConfig } from "@alchemy/shared/credits-config";

import { serverBrand } from "../lib/brand";
import { createLogger, errorMessage } from "../lib/logger";
import type { OpsEvent } from "../services/platform-watchdog";
import {
	type AiPricing,
	aiPricing,
	type StepTokens,
	stepCostMicroUsd,
} from "./ai-pricing";
import type { DailySpendStore } from "./daily-spend-store";
import { aiDailyCap, aiPriceMissing } from "./errors";
import { holdsExpireBefore } from "./holds";
import type { CreditsWallet } from "./wallet";

const log = createLogger("credits.ai");

export interface AiGateOptions {
	/** One-off operator alert (mail and ops webhook). */
	alert: (event: OpsEvent) => Promise<void>;
	config: CreditsConfig;
	dailySpend: DailySpendStore;
	now?: () => Date;
	wallet: CreditsWallet;
}

export interface AiCallStart {
	/** The wallet that pays (the server owner, or the caller of the general chat). */
	accountId: string;
	/** Shown on the charge, e.g. "Ask Alchemy". */
	label: string;
	model: string;
	serverId: string | null;
}

/** A finished step as the AI SDK passes it to `onStepEnd` and stop conditions. */
interface StepWithUsage {
	usage: StepTokens;
}

/**
 * The gate in front of every AI answer: the model must have a price, the
 * whole site must be under its daily dollar cap (also with billing off),
 * and with billing on the paying wallet must hold enough credits. The
 * answer's real provider cost is settled on both when it ends.
 */
export class AiGate {
	private readonly options: AiGateOptions;
	private readonly now: () => Date;

	constructor(options: AiGateOptions) {
		this.options = options;
		this.now = options.now ?? (() => new Date());
	}

	/**
	 * Hold the highest cost of one answer on the daily cap and, with billing
	 * on, on the wallet. Throws `ai_price_missing`, `ai_daily_cap`,
	 * `credits_empty` or `credits_unavailable`; nothing stays held then.
	 */
	async begin(start: AiCallStart): Promise<AiCallMeter> {
		const { config, dailySpend, wallet } = this.options;
		const pricing = aiPricing(config, start.model);
		if (!pricing) {
			throw aiPriceMissing(start.model);
		}
		const now = this.now();
		const day = utcDay(now);
		const callId = randomUUID();
		await dailySpend.dropExpiredHolds(day, holdsExpireBefore(now));
		const underCap = await dailySpend.reserve(
			day,
			{ amount: pricing.holdMicroUsd, at: now, id: callId },
			usdToMicroUsd(config.aiDailyCapUsd)
		);
		if (!underCap) {
			await this.alertCapOnce(day, now);
			throw aiDailyCap({ resetsAt: nextUtcMidnight(now).toISOString() });
		}
		let walletHold: string | null = null;
		if (wallet.billingEnabled) {
			try {
				walletHold = await wallet.reserve(start.accountId, pricing.holdMc);
			} catch (error) {
				await dailySpend.settle(day, callId, 0);
				throw error;
			}
		}
		return new AiCallMeter({
			callId,
			dailySpend,
			day,
			now: this.now,
			pricing,
			start,
			wallet,
			walletHold,
		});
	}

	/** One alert per UTC day, from whichever request saw the cap first. */
	private async alertCapOnce(day: string, now: Date): Promise<void> {
		const { alert, config, dailySpend } = this.options;
		try {
			if (!(await dailySpend.markAlerted(day, now))) {
				return;
			}
			const record = await dailySpend.get(day);
			const spent = ((record?.spentMicroUsd ?? 0) / 1_000_000).toFixed(2);
			await alert({
				key: `ai_daily_cap:${day}`,
				message: `Ask ${serverBrand().name} used $${spent} of its $${config.aiDailyCapUsd.toFixed(2)} daily provider budget on ${day} (UTC). Every AI request is refused until midnight UTC. If this is expected use, raise aiDailyCapUsd in packages/shared/src/credits-config.ts.`,
				title: "AI daily cap reached",
			});
		} catch (error) {
			log.error("ai daily cap alert failed", { error: errorMessage(error) });
		}
	}
}

interface AiCallMeterInit {
	callId: string;
	dailySpend: DailySpendStore;
	day: string;
	now: () => Date;
	pricing: AiPricing;
	start: AiCallStart;
	wallet: CreditsWallet;
	/** The wallet hold id; null with billing off (nothing is charged). */
	walletHold: string | null;
}

/**
 * Measures one running AI answer. Pass its handlers to `streamText`
 * (`onStepStart`, `onStepEnd`, `onEnd`, `onAbort`, `onError`,
 * `budgetReached` among the stop conditions, `maxOutputTokens`); the first
 * of end, abort or error settles the real cost of the steps, once.
 *
 * A step cut off by an abort (the person pressed stop, left, or the answer
 * timed out) has no token count, and its text was already streamed: it is
 * charged as the rest of the answer's hold (an unknown cost is never free).
 * A step cut off by a provider error is not charged.
 */
export class AiCallMeter {
	readonly maxOutputTokens: number;
	private readonly init: AiCallMeterInit;
	private spentMicroUsd = 0;
	private stepsStarted = 0;
	private stepsEnded = 0;
	private cutOffByAbort = false;
	private finished: Promise<void> | null = null;

	constructor(init: AiCallMeterInit) {
		this.init = init;
		this.maxOutputTokens = init.pricing.maxOutputTokens;
	}

	/** A model step starts (`onStepStart`). */
	readonly onStepStart = (): void => {
		this.stepsStarted += 1;
	};

	/** Add the cost of a finished step (`onStepEnd`). */
	readonly onStepEnd = (step: StepWithUsage): void => {
		this.stepsEnded += 1;
		this.spentMicroUsd += stepCostMicroUsd(this.init.pricing, step.usage);
	};

	/**
	 * Stop condition: stop before a further step could pass the answer's
	 * highest cost (a next step is assumed to cost at least as much as the
	 * last one, since the conversation only grows).
	 */
	readonly budgetReached = ({
		steps,
	}: {
		steps: readonly StepWithUsage[];
	}): boolean => {
		let total = 0;
		let last = 0;
		for (const step of steps) {
			last = stepCostMicroUsd(this.init.pricing, step.usage);
			total += last;
		}
		return total + last > this.init.pricing.holdMicroUsd;
	};

	readonly onEnd = (): Promise<void> => this.finish();
	readonly onAbort = (): Promise<void> => {
		this.cutOffByAbort ||=
			this.finished === null && this.stepsStarted > this.stepsEnded;
		return this.finish();
	};
	readonly onError = ({ error }: { error: unknown }): Promise<void> => {
		log.warn("ai answer failed", {
			error: errorMessage(error),
			model: this.init.pricing.model,
		});
		return this.finish();
	};

	/** Settle the real cost on the daily cap and the wallet (once; later calls wait for it). */
	finish(): Promise<void> {
		this.finished ??= this.settle();
		return this.finished;
	}

	private async settle(): Promise<void> {
		const { callId, dailySpend, day, pricing, start, wallet, walletHold } =
			this.init;
		const costMicroUsd = this.cutOffByAbort
			? Math.max(this.spentMicroUsd, pricing.holdMicroUsd)
			: this.spentMicroUsd;
		const chargeMc = microUsdToMillicredits(costMicroUsd, pricing.margin);
		// Two separate writes: a failure of one never skips the other.
		try {
			await dailySpend.settle(day, callId, costMicroUsd);
		} catch (error) {
			// The hold expires on its own; the day's spend misses this cost.
			log.error("ai answer cost could not be added to the daily spend", {
				callId,
				costMicroUsd,
				day,
				error: errorMessage(error),
			});
		}
		if (walletHold === null) {
			return;
		}
		try {
			await wallet.settle(
				start.accountId,
				walletHold,
				chargeMc > 0
					? {
							amount: chargeMc,
							at: this.init.now(),
							id: `ai:${callId}`,
							kind: "ai",
							label: start.label,
							serverId: start.serverId,
						}
					: null
			);
		} catch (error) {
			// The hold expires on its own; the charge must be recovered by hand.
			log.error("ai answer charge could not be recorded", {
				accountId: start.accountId,
				callId,
				chargeMc,
				error: errorMessage(error),
			});
		}
	}
}
