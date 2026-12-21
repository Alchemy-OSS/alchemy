import { flexHourMc } from "@alchemy/shared/flex";

import { createLogger, errorMessage } from "../lib/logger";
import type { FlexBilling } from "./billing";
import { flexSizeOf, hourConfirmed } from "./ledger";
import type { FlexNotifier } from "./notify";
import type { FlexRecord, FlexStore } from "./store";

const log = createLogger("flex-meter");

/** Hibernate reason of a Flex server whose credit ran out. */
export const FLEX_CREDIT_OUT_REASON = "flex_credit_out";

/** How often running Flex servers are looked at. */
export const FLEX_METER_INTERVAL_MS = 30_000;

export interface FlexMeterOptions {
	billing: FlexBilling;
	intervalMs?: number;
	notify: FlexNotifier;
	now?: () => Date;
	/** Queues the server's sleep (backup, then its machine is deleted). */
	sleep: (serverId: string) => Promise<void>;
	store: FlexStore;
}

/**
 * Pays the hours of running Flex servers (issue #117): shortly before the
 * paid hour ends the next one is charged; when the wallet refuses it the
 * owner and players are told and the server goes to sleep. While credit
 * covers fewer than two more hours the owner is warned once (again after
 * a top-up and a new low).
 *
 * A balance that cannot be read (Polar down) does not end a paid hour: the
 * meter tries again until the confirmed paid time is over, then the server
 * sleeps. A charge left pending on a server that is no longer running is
 * settled (or taken back) without paying a new hour.
 */
export class FlexMeter {
	private readonly options: FlexMeterOptions;
	private readonly now: () => Date;
	private timer: ReturnType<typeof setInterval> | null = null;
	private running: Promise<void> | null = null;

	constructor(options: FlexMeterOptions) {
		this.options = options;
		this.now = options.now ?? (() => new Date());
	}

	start(): void {
		if (this.timer) {
			return;
		}
		this.timer = setInterval(() => {
			this.tick().catch((error: unknown) =>
				log.warn("flex meter tick failed", { error: errorMessage(error) })
			);
		}, this.options.intervalMs ?? FLEX_METER_INTERVAL_MS);
		this.timer.unref?.();
	}

	async stop(): Promise<void> {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		await this.running;
	}

	/** One pass over the running Flex servers (one at a time per process). */
	tick(): Promise<void> {
		this.running ??= this.pass().finally(() => {
			this.running = null;
		});
		return this.running;
	}

	private async pass(): Promise<void> {
		const { billing, store } = this.options;
		for (const record of await store.running()) {
			await this.meter(record).catch((error: unknown) =>
				log.warn("flex hour not metered", {
					error: errorMessage(error),
					serverId: record.id,
				})
			);
		}
		for (const record of await store.unsettled()) {
			await billing.settleLeftover(record.id).catch((error: unknown) =>
				log.warn("flex charge not settled", {
					error: errorMessage(error),
					serverId: record.id,
				})
			);
		}
	}

	private async meter(record: FlexRecord): Promise<void> {
		const { billing, notify, sleep, store } = this.options;
		const outcome = await billing.payNextHour(record.id);
		if (outcome.kind === "busy" || outcome.kind === "not_due") {
			return;
		}
		if (outcome.kind === "refused") {
			const current = (await store.get(record.id)) ?? record;
			if (
				outcome.code === "credits_unavailable" &&
				hourConfirmed(current.flex, this.now())
			) {
				return;
			}
			log.info("flex server out of credit: sleeping", { serverId: record.id });
			await notify.creditOut(current);
			await sleep(record.id);
			return;
		}
		const paid = { ...record, flex: outcome.ledger };
		if (!(await billing.creditLow(paid))) {
			if (paid.flex.lowCreditWarnedAt) {
				await store.flag(record.id, { lowCreditWarnedAt: null });
			}
			return;
		}
		if (paid.flex.lowCreditWarnedAt) {
			return;
		}
		await store.flag(record.id, { lowCreditWarnedAt: this.now() });
		await notify.creditLow(paid, await this.hoursLeft(paid));
	}

	/** Whole hours the owner's credit still pays. */
	private async hoursLeft(record: FlexRecord): Promise<number> {
		const size = flexSizeOf(record.flex);
		const spendable = await this.options.billing.spendableMc(record.userId);
		if (!(size && spendable !== null)) {
			return 0;
		}
		return Math.max(0, Math.floor(spendable / flexHourMc(size)));
	}
}
