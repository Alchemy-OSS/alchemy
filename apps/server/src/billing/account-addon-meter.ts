import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { AccountAddonPendingEvent } from "@alchemy/db/models/account-addon.model";
import { accountAddonMeter } from "@alchemy/shared/addon-meters";

import { createLogger, errorMessage } from "../lib/logger";
import type { AccountAddonRow, AccountAddonStore } from "./account-addon-store";
import { usageServersGoneAt } from "./account-paid-servers";
import {
	isClientRejection,
	MAX_REJECTED_ATTEMPTS,
	USAGE_EVENT_NAME,
	usageBackoffMs,
} from "./usage";

const log = createLogger("billing.account-addons");

const MINUTE_MS = 60_000;
/** At most this many Polar events per ingest call (as the server meter). */
const EVENTS_PER_BATCH = 480;

/**
 * Account add-ons paid with the plan under usage billing (priority
 * support) go on the account's own usage invoice: every row is metered in
 * whole minutes and reported as one `gameserver.runtime` event per
 * advance, with the account as the customer, the add-on's meter state and
 * `minutes` counting unit-minutes. Runs on the usage meter's tick, under
 * its lease (wired in `index.ts`).
 *
 * Each advance is claimed with a compare-and-set and kept as the row's
 * pending event until Polar acknowledges it; a retry resends the same
 * event id, so Polar deduplicates a resend after an ambiguous failure.
 */

export type AccountMeterStep =
	/** Nothing to bill yet (less than a minute, or an unknown add-on). */
	| { action: "none" }
	/** Ended and fully reported: close the row. */
	| { action: "close" }
	/** Bill the minutes since `meteredThrough` as a new event. */
	| { action: "claim"; pending: AccountAddonPendingEvent }
	/** An earlier event was not acknowledged: send it again as it is. */
	| { action: "resend"; pending: AccountAddonPendingEvent };

/**
 * What the meter does with a row at `now`. An ended row is billed up to
 * its end; the last part of a minute before the end is not billed.
 */
export function accountAddonStep(
	row: AccountAddonRow,
	now: Date
): AccountMeterStep {
	if (row.pending) {
		return { action: "resend", pending: row.pending };
	}
	if (!accountAddonMeter(row.addonId)) {
		return { action: "none" };
	}
	const until =
		row.endedAt && row.endedAt.getTime() < now.getTime() ? row.endedAt : now;
	const from = row.meteredThrough;
	const minutes = Math.floor((until.getTime() - from.getTime()) / MINUTE_MS);
	if (minutes < 1) {
		return row.status === "ended" ? { action: "close" } : { action: "none" };
	}
	const to = new Date(from.getTime() + minutes * MINUTE_MS);
	return {
		action: "claim",
		pending: {
			from,
			id: `account:${row.id}:${to.getTime()}`,
			minutes: minutes * row.units,
			to,
		},
	};
}

/** The Polar event of a pending advance (null for an add-on without a meter). */
export function accountAddonEvent(
	row: Pick<AccountAddonRow, "accountId" | "addonId">,
	pending: AccountAddonPendingEvent,
	now: Date
) {
	const meter = accountAddonMeter(row.addonId);
	if (!meter) {
		return null;
	}
	return {
		externalCustomerId: row.accountId,
		externalId: pending.id,
		metadata: {
			minutes: pending.minutes,
			planId: "",
			serverId: "",
			state: meter.meterState,
		},
		name: USAGE_EVENT_NAME,
		timestamp: now,
	};
}

interface Outgoing {
	pending: AccountAddonPendingEvent;
	row: AccountAddonRow;
}

export interface AccountAddonMeterOptions {
	/**
	 * When the account's last usage-billed server went, or null while one is
	 * billed (default: MongoDB, `usageServersGoneAt`).
	 */
	paidServersGoneAt?: (accountId: string, now: Date) => Promise<Date | null>;
}

export class AccountAddonMeter {
	private readonly polar: PolarClient;
	private readonly store: AccountAddonStore;
	private readonly paidServersGoneAt: NonNullable<
		AccountAddonMeterOptions["paidServersGoneAt"]
	>;

	constructor(
		polar: PolarClient,
		store: AccountAddonStore,
		options: AccountAddonMeterOptions = {}
	) {
		this.polar = polar;
		this.store = store;
		this.paidServersGoneAt = options.paidServersGoneAt ?? usageServersGoneAt;
	}

	/**
	 * verify-B money-addons 1: an account add-on rides on a usage-billed
	 * server. When the account's last one went, its active rows end at that
	 * moment (never before what is already metered), so nothing is billed
	 * on an invoice no server carries.
	 */
	private async withoutPaidServer(
		row: AccountAddonRow,
		now: Date,
		goneAt: Map<string, Date | null>
	): Promise<AccountAddonRow> {
		if (row.status !== "active") {
			return row;
		}
		if (!goneAt.has(row.accountId)) {
			goneAt.set(
				row.accountId,
				await this.paidServersGoneAt(row.accountId, now)
			);
		}
		const gone = goneAt.get(row.accountId);
		if (!gone) {
			return row;
		}
		const at = new Date(Math.max(gone.getTime(), row.meteredThrough.getTime()));
		await this.store.end(row.accountId, row.addonId, at);
		log.info("account add-on ended: no paid server left", {
			accountId: row.accountId,
			addonId: row.addonId,
		});
		return { ...row, endedAt: at, status: "ended" };
	}

	/** Meters every row and reports the pending events; returns events sent. */
	async tick(now = new Date()): Promise<number> {
		const outgoing: Outgoing[] = [];
		const goneAt = new Map<string, Date | null>();
		for (const listed of await this.store.meterable(now)) {
			const row = await this.withoutPaidServer(listed, now, goneAt);
			const step = accountAddonStep(row, now);
			if (step.action === "close") {
				await this.store.close(row.id);
			} else if (step.action === "resend") {
				outgoing.push({ pending: step.pending, row });
			} else if (
				step.action === "claim" &&
				(await this.store.claim(row.id, row.meteredThrough, step.pending))
			) {
				outgoing.push({ pending: step.pending, row });
			}
		}
		let sent = 0;
		for (let i = 0; i < outgoing.length; i += EVENTS_PER_BATCH) {
			const result = await this.report(
				outgoing.slice(i, i + EVENTS_PER_BATCH),
				now
			);
			sent += result.sent;
			if (result.unreachable) {
				break;
			}
		}
		return sent;
	}

	private async ingest(batch: Outgoing[], now: Date): Promise<void> {
		const events = batch.flatMap(({ pending, row }) => {
			const event = accountAddonEvent(row, pending, now);
			return event ? [event] : [];
		});
		if (events.length > 0) {
			await this.polar.events.ingest({ events });
		}
		for (const { pending, row } of batch) {
			await this.store.reported(row.id, pending.id);
		}
	}

	/** One batch; a 4xx on the batch falls back to one event per call. */
	private async report(
		batch: Outgoing[],
		now: Date
	): Promise<{ sent: number; unreachable: boolean }> {
		try {
			await this.ingest(batch, now);
			return { sent: batch.length, unreachable: false };
		} catch (error) {
			if (!isClientRejection(error) || batch.length === 1) {
				await this.markFailed(batch, error, now);
				return { sent: 0, unreachable: !isClientRejection(error) };
			}
		}
		let sent = 0;
		for (const item of batch) {
			try {
				await this.ingest([item], now);
				sent += 1;
			} catch (error) {
				await this.markFailed([item], error, now);
				if (!isClientRejection(error)) {
					return { sent, unreachable: true };
				}
			}
		}
		return { sent, unreachable: false };
	}

	/** Back off, or write off an event Polar keeps rejecting on its own. */
	private async markFailed(
		batch: Outgoing[],
		error: unknown,
		now: Date
	): Promise<void> {
		const message = errorMessage(error).slice(0, 500);
		const rejectedAlone = batch.length === 1 && isClientRejection(error);
		log.error("polar account add-on ingest failed", {
			error: message,
			events: batch.length,
		});
		for (const { pending, row } of batch) {
			if (rejectedAlone && row.attempts + 1 >= MAX_REJECTED_ATTEMPTS) {
				log.error(
					"account add-on event written off after repeated rejections",
					{
						accountId: row.accountId,
						addonId: row.addonId,
						eventId: pending.id,
					}
				);
				await this.store.reported(row.id, pending.id);
				continue;
			}
			await this.store.failed(
				row.id,
				message,
				new Date(now.getTime() + usageBackoffMs(row.attempts))
			);
		}
	}
}
