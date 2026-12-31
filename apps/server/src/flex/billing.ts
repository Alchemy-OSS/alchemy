import type { GameServerFlex } from "@alchemy/db/models/game-server-flex";
import { creditsToMillicredits } from "@alchemy/shared/credits";
import {
	FLEX_LOW_CREDIT_HOURS,
	type FlexSize,
	flexHourChargeMc,
	flexHourMc,
	flexMonth,
} from "@alchemy/shared/flex";

import type { WalletCharge } from "../credits/wallet-store";
import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import {
	flexSizeOf,
	hourPaid,
	inMonth,
	nextHourDue,
	planNextHour,
	reverted,
	settled,
} from "./ledger";
import type { FlexRecord, FlexStore } from "./store";

const log = createLogger("flex-billing");

/** How often a first hour that another writer is paying is looked at again. */
const BUSY_RETRIES = 3;

/** What Flex needs of the credits wallet (`CreditsWallet`). */
export interface FlexWallet {
	readonly billingEnabled: boolean;
	debit: (
		accountId: string,
		charge: WalletCharge
	) => Promise<"charged" | "duplicate">;
	view: (accountId: string) => Promise<{ spendableCredits: number | null }>;
}

/** Why an hour could not be paid. */
export type FlexRefusalCode = "credits_empty" | "credits_unavailable";

export type FlexHourOutcome =
	/** The hour is paid (charged, free past the cap, or free with billing off). */
	| { amountMc: number; kind: "paid"; ledger: GameServerFlex }
	/** The paid time does not end soon: nothing to pay yet. */
	| { kind: "not_due"; ledger: GameServerFlex }
	/** The wallet refused the hour: the server must not run it. */
	| { code: FlexRefusalCode; kind: "refused"; message: string }
	/** Another writer changed the ledger first (the next tick retries). */
	| { kind: "busy" };

export const FLEX_NO_CREDIT_MESSAGE =
	"Not enough credit for the next Flex hour. Add credits to start the server.";

const refusalOf = (
	error: unknown
): { code: FlexRefusalCode; message: string } | null => {
	if (
		error instanceof ApiHttpError &&
		(error.code === "credits_empty" || error.code === "credits_unavailable")
	) {
		return { code: error.code, message: error.message };
	}
	return null;
};

/**
 * Prepaid hours of Flex servers (issue #117): every hour is charged from
 * the owner's credit before it runs; once a month's charges reach the
 * size's cap the rest of the month is free (still counted). With billing
 * off (`BILLING_MODE=disabled`) hours are counted and nothing is charged.
 */
export class FlexBilling {
	private readonly now: () => Date;
	private readonly store: FlexStore;
	private readonly wallet: FlexWallet;

	constructor(options: {
		now?: () => Date;
		store: FlexStore;
		wallet: FlexWallet;
	}) {
		this.now = options.now ?? (() => new Date());
		this.store = options.store;
		this.wallet = options.wallet;
	}

	/** What the next hour of `record` costs now (0 past the cap or with billing off). */
	nextHourMc(flex: GameServerFlex, size: FlexSize): number {
		if (!this.wallet.billingEnabled) {
			return 0;
		}
		const at =
			flex.paidUntil && flex.paidUntil > this.now()
				? flex.paidUntil
				: this.now();
		return flexHourChargeMc(size, inMonth(flex, at).chargedMc);
	}

	/** Credits the owner may spend, in millicredits; null when unknown or billing is off. */
	async spendableMc(accountId: string): Promise<number | null> {
		if (!this.wallet.billingEnabled) {
			return null;
		}
		const view = await this.wallet.view(accountId).catch(() => null);
		const credits = view?.spendableCredits ?? null;
		return credits === null ? null : creditsToMillicredits(credits);
	}

	/**
	 * Whether the owner can pay the server's next hour (a wake, a create):
	 * null when yes, else the refusal. Nothing is charged.
	 */
	async refusalFor(
		record: Pick<FlexRecord, "flex" | "userId">
	): Promise<{ code: FlexRefusalCode; message: string } | null> {
		const size = flexSizeOf(record.flex);
		if (!size) {
			return { code: "credits_unavailable", message: "Unknown Flex size" };
		}
		if (hourPaid(record.flex, this.now())) {
			return null;
		}
		const cost = this.nextHourMc(record.flex, size);
		if (cost === 0) {
			return null;
		}
		const spendable = await this.spendableMc(record.userId);
		if (spendable === null) {
			return {
				code: "credits_unavailable",
				message:
					"Your credits balance cannot be checked right now. Try again in a few minutes.",
			};
		}
		return spendable < cost
			? { code: "credits_empty", message: FLEX_NO_CREDIT_MESSAGE }
			: null;
	}

	/**
	 * Pays the server's next hour when it is due (`nextHourDue`; always for
	 * a server starting from sleep). A pending charge left by a crash is
	 * settled first.
	 */
	async payNextHour(serverId: string): Promise<FlexHourOutcome> {
		const record = await this.store.get(serverId);
		if (!record) {
			return {
				code: "credits_unavailable",
				kind: "refused",
				message: "Not a Flex server",
			};
		}
		const size = flexSizeOf(record.flex);
		if (!size) {
			return {
				code: "credits_unavailable",
				kind: "refused",
				message: "Unknown Flex size",
			};
		}
		let { flex } = record;
		if (flex.pending) {
			const replay = await this.settlePending(record, flex);
			if (replay.kind !== "paid") {
				return replay;
			}
			flex = replay.ledger;
		}
		const now = this.now();
		if (!nextHourDue(flex, now)) {
			return { kind: "not_due", ledger: flex };
		}
		const { charge, next } = planNextHour(flex, size, serverId, now);
		const amountMc = this.wallet.billingEnabled ? charge.amountMc : 0;
		const written: GameServerFlex = {
			...next,
			chargedMc: next.chargedMc - charge.amountMc + amountMc,
			pending: { ...charge, amountMc },
		};
		if (!(await this.store.swap(serverId, flex, written))) {
			return { kind: "busy" };
		}
		return await this.settlePending({ ...record, flex: written }, written);
	}

	/**
	 * `payNextHour` for a start that waits for its hour. The meter may be
	 * paying the same hour right now (#302): "busy" is then looked at again,
	 * and finds the hour paid. The charge id keeps it at one charge.
	 */
	async payFirstHour(serverId: string): Promise<FlexHourOutcome> {
		let outcome = await this.payNextHour(serverId);
		for (let i = 0; i < BUSY_RETRIES && outcome.kind === "busy"; i += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: one try after another
			outcome = await this.payNextHour(serverId);
		}
		return outcome;
	}

	/**
	 * Settles a charge left pending by a crash or an outage without paying
	 * a new hour (a server that went to sleep meanwhile).
	 */
	async settleLeftover(serverId: string): Promise<FlexHourOutcome | null> {
		const record = await this.store.get(serverId);
		return record?.flex.pending
			? await this.settlePending(record, record.flex)
			: null;
	}

	/** Charges the ledger's pending hour (idempotent by its id), then clears or reverts it. */
	private async settlePending(
		record: FlexRecord,
		flex: GameServerFlex
	): Promise<FlexHourOutcome> {
		const { pending } = flex;
		if (!pending) {
			return { amountMc: 0, kind: "paid", ledger: flex };
		}
		const size = flexSizeOf(flex);
		try {
			if (pending.amountMc > 0) {
				await this.wallet.debit(record.userId, {
					amount: pending.amountMc,
					at: pending.start,
					id: pending.id,
					kind: "flex",
					label: `Flex ${size?.memoryGb ?? "?"} GB, 1 hour (${flexMonth(pending.start)})`,
					serverId: record.id,
				});
			}
		} catch (error) {
			const refusal = refusalOf(error);
			if (!refusal) {
				// Unknown failure: the charge stays pending and is replayed.
				log.warn("flex hour charge failed", {
					error: errorMessage(error),
					serverId: record.id,
				});
				return {
					code: "credits_unavailable",
					kind: "refused",
					message:
						"Your credits balance cannot be checked right now. Try again in a few minutes.",
				};
			}
			const back = reverted(flex);
			await this.store.swap(record.id, flex, back);
			return { ...refusal, kind: "refused" };
		}
		const done = settled(flex);
		if (!(await this.store.swap(record.id, flex, done))) {
			return { kind: "busy" };
		}
		return { amountMc: pending.amountMc, kind: "paid", ledger: done };
	}

	/**
	 * Whether credit runs low: it covers fewer than `FLEX_LOW_CREDIT_HOURS`
	 * more paid hours (never past the cap or with billing off).
	 */
	async creditLow(
		record: Pick<FlexRecord, "flex" | "userId">
	): Promise<boolean> {
		const size = flexSizeOf(record.flex);
		if (!(size && this.wallet.billingEnabled)) {
			return false;
		}
		const next = this.nextHourMc(record.flex, size);
		if (next === 0) {
			return false;
		}
		const spendable = await this.spendableMc(record.userId);
		return (
			spendable !== null && spendable < FLEX_LOW_CREDIT_HOURS * flexHourMc(size)
		);
	}
}
