import {
	CREDITS_METER_PROPERTY,
	CREDITS_USAGE_EVENT_NAME,
} from "@alchemy/shared/credits";

import { createLogger } from "../lib/logger";
import type { AutoTopUp } from "./auto-top-up";
import type { PackRefund, PolarCredits } from "./polar-credits";

const log = createLogger("credits.refunds");

/** A refunded credit pack order. */
export interface RefundedPack {
	accountId: string;
	/** Credits the pack added. */
	credits: number;
	/** What the order cost before tax, in US cents. */
	netCents: number;
	orderId: string;
}

export interface CreditPackRefundsOptions {
	autoTopUp: Pick<AutoTopUp, "pauseForRefund">;
	polar: Pick<PolarCredits, "creditRefund" | "ingestCharges" | "packRefunds">;
	/** Read the wallet's balance from Polar again. */
	refreshWallet: (accountId: string) => Promise<unknown>;
}

/**
 * Credits one refund takes back: the share of the pack's price that was
 * paid back, rounded up, at most the whole pack.
 */
export function refundedCredits(
	pack: Pick<RefundedPack, "credits" | "netCents">,
	amountCents: number
): number {
	if (pack.netCents <= 0) {
		return pack.credits;
	}
	const share = Math.ceil((pack.credits * amountCents) / pack.netCents);
	return Math.min(pack.credits, Math.max(0, share));
}

/**
 * Refunded credit packs. Polar takes a pack's credits back only when the
 * refund also revokes the benefits, and then all of them; any other refund
 * would leave the customer with credits they no longer paid for. Those are
 * used up here by one meter event per refund, whose id comes from the
 * refund, so a repeated or parallel webhook takes nothing twice. Credits
 * spent already leave the balance below zero, which blocks spending.
 */
export class CreditPackRefunds {
	private readonly options: CreditPackRefundsOptions;

	constructor(options: CreditPackRefundsOptions) {
		this.options = options;
	}

	/** Throws when Polar cannot be reached; safe to run again. */
	async takeBack(pack: RefundedPack): Promise<void> {
		const { autoTopUp, polar, refreshWallet } = this.options;
		const { accountId, orderId } = pack;
		const refunds = await polar.packRefunds(orderId);
		if (refunds.length === 0) {
			return;
		}
		// First, so the lower balance cannot charge the customer again.
		const latest = Math.max(...refunds.map(({ at }) => at.getTime()));
		await autoTopUp.pauseForRefund(accountId, new Date(latest));
		const ours = refunds.filter((refund) => !refund.creditsRevoked);
		if (ours.length > 0) {
			await this.useUp(pack, ours);
		}
		if (ours.length < refunds.length) {
			await this.giveBack(pack, ours);
		}
		log.info("refunded credit pack taken back", {
			accountId,
			orderId,
			refunds: refunds.length,
		});
		await refreshWallet(accountId);
	}

	private async useUp(
		pack: RefundedPack,
		refunds: readonly PackRefund[]
	): Promise<void> {
		await this.options.polar.ingestCharges(
			refunds.map(({ amountCents, at, id }) => ({
				externalCustomerId: pack.accountId,
				externalId: `credits-refund:${id}`,
				metadata: {
					[CREDITS_METER_PROPERTY]: refundedCredits(pack, amountCents),
					kind: "refund",
				},
				name: CREDITS_USAGE_EVENT_NAME,
				timestamp: at,
			}))
		);
	}

	/**
	 * Polar removed the whole pack with a later refund, so what the part
	 * refunds took before goes back; together they cancel out on every run.
	 */
	private async giveBack(
		pack: RefundedPack,
		refunds: readonly PackRefund[]
	): Promise<void> {
		for (const { amountCents, id } of refunds) {
			const credits = refundedCredits(pack, amountCents);
			if (credits > 0) {
				await this.options.polar.creditRefund(
					pack.accountId,
					credits,
					`credits-refund-undo:${id}`
				);
			}
		}
	}
}
