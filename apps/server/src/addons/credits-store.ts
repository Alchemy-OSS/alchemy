import {
	AddonCredits,
	type AddonCreditsFields,
} from "@alchemy/db/models/addon-credits.model";

import type { AddonCreditsStore, CreditsSubscription } from "./credits-renewal";
import type { AddonPayer } from "./quote";

/** The live states the renewal chore charges. */
const LIVE: CreditsSubscription["status"][] = ["active", "payment_needed"];

function toSubscription(doc: AddonCreditsFields): CreditsSubscription {
	return {
		accountId: doc.accountId,
		addonId: doc.addonId,
		anchor: doc.anchor,
		nextChargeAt: doc.nextChargeAt,
		...(doc.paidQuantity === null ? {} : { paidQuantity: doc.paidQuantity }),
		paymentNeededSince: doc.paymentNeededSince,
		periodsCharged: doc.periodsCharged,
		quantity: doc.quantity,
		serverId: doc.serverId,
		status: doc.status,
	};
}

/**
 * Credit-paid add-ons in MongoDB (`addon_credits`), so subscriptions survive
 * restarts and the renewal chore finds them on any API instance.
 */
export class MongoAddonCreditsStore implements AddonCreditsStore {
	async due(now: Date): Promise<CreditsSubscription[]> {
		const docs = await AddonCredits.find({
			nextChargeAt: { $lte: now },
			status: { $in: LIVE },
		})
			.lean<AddonCreditsFields[]>()
			.exec();
		return docs.map(toSubscription);
	}

	async find(
		payer: AddonPayer,
		addonId: string
	): Promise<CreditsSubscription | null> {
		const doc = await AddonCredits.findOne({
			accountId: payer.accountId,
			addonId,
			serverId: payer.serverId,
		})
			.lean<AddonCreditsFields>()
			.exec();
		return doc ? toSubscription(doc) : null;
	}

	async save(subscription: CreditsSubscription): Promise<void> {
		await AddonCredits.updateOne(
			{
				accountId: subscription.accountId,
				addonId: subscription.addonId,
				serverId: subscription.serverId,
			},
			{
				$set: {
					anchor: subscription.anchor,
					nextChargeAt: subscription.nextChargeAt,
					paidQuantity: subscription.paidQuantity ?? null,
					paymentNeededSince: subscription.paymentNeededSince,
					periodsCharged: subscription.periodsCharged,
					quantity: subscription.quantity,
					status: subscription.status,
					updatedAt: new Date(),
				},
			},
			{ upsert: true }
		).exec();
	}
}
