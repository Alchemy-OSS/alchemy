import {
	CreditAutoTopUp,
	type CreditAutoTopUpFields,
} from "@alchemy/db/models/credit-auto-top-up.model";
import type { AutoTopUpPauseReason } from "@alchemy/shared/credits-top-up";

import type {
	AutoTopUpRecord,
	AutoTopUpSettings,
	AutoTopUpStore,
	TopUpAttempt,
} from "./auto-top-up-store";
import { ensureDocument } from "./mongo-ensure";

function toRecord(doc: CreditAutoTopUpFields): AutoTopUpRecord {
	return {
		accountId: doc._id,
		attempt: doc.attempt
			? {
					consentAt: doc.attempt.consentAt,
					creditedUnits: doc.attempt.creditedUnits,
					id: doc.attempt.id,
					orderId: doc.attempt.orderId ?? null,
					packId: doc.attempt.packId,
					priceCents: doc.attempt.priceCents,
					startedAt: doc.attempt.startedAt,
				}
			: null,
		consentAt: doc.consentAt ?? null,
		creditedBefore: doc.creditedBefore ?? null,
		enabled: doc.enabled,
		lastTopUpAt: doc.lastTopUpAt ?? null,
		month: doc.month,
		monthlyCapCents: doc.monthlyCapCents,
		packId: doc.packId,
		pausedReason: doc.pausedReason ?? null,
		spentCents: doc.spentCents,
		thresholdCredits: doc.thresholdCredits,
	};
}

/** The attempt as its current holder knows it. */
function heldBy(accountId: string, attempt: TopUpAttempt) {
	return {
		_id: accountId,
		"attempt.id": attempt.id,
		"attempt.startedAt": attempt.startedAt,
	};
}

/** {@link AutoTopUpStore} on `credit_auto_top_ups`: every rule is one conditional write. */
export class MongoAutoTopUpStore implements AutoTopUpStore {
	async get(accountId: string): Promise<AutoTopUpRecord | null> {
		const doc = await CreditAutoTopUp.findById(accountId)
			.lean<CreditAutoTopUpFields>()
			.exec();
		return doc ? toRecord(doc) : null;
	}

	async saveSettings(
		accountId: string,
		settings: AutoTopUpSettings
	): Promise<void> {
		const fields = { ...settings, pausedReason: null };
		await ensureDocument(CreditAutoTopUp, accountId, {
			...fields,
			attempt: null,
			creditedBefore: null,
			lastTopUpAt: null,
			month: "",
			spentCents: 0,
		});
		await CreditAutoTopUp.updateOne(
			{ _id: accountId },
			{ $set: fields }
		).exec();
	}

	async claim(
		read: AutoTopUpRecord,
		attempt: TopUpAttempt,
		month: string,
		spentCents: number
	): Promise<boolean> {
		const result = await CreditAutoTopUp.updateOne(
			{
				_id: read.accountId,
				attempt: null,
				consentAt: read.consentAt,
				enabled: true,
				lastTopUpAt: read.lastTopUpAt,
				month: read.month,
				monthlyCapCents: read.monthlyCapCents,
				packId: read.packId,
				pausedReason: null,
				spentCents: read.spentCents,
			},
			{ $set: { attempt, month, spentCents } }
		).exec();
		return result.modifiedCount === 1;
	}

	async takeOver(
		accountId: string,
		attempt: TopUpAttempt,
		startedAt: Date
	): Promise<boolean> {
		const result = await CreditAutoTopUp.updateOne(heldBy(accountId, attempt), {
			$set: { "attempt.startedAt": startedAt },
		}).exec();
		return result.modifiedCount === 1;
	}

	async saveOrder(
		accountId: string,
		attempt: TopUpAttempt,
		orderId: string
	): Promise<boolean> {
		const result = await CreditAutoTopUp.updateOne(
			{
				...heldBy(accountId, attempt),
				"attempt.orderId": null,
				consentAt: attempt.consentAt,
				enabled: true,
				pausedReason: null,
			},
			{ $set: { "attempt.orderId": orderId } }
		).exec();
		return result.modifiedCount === 1;
	}

	async markPaid(
		accountId: string,
		attempt: TopUpAttempt,
		at: Date
	): Promise<boolean> {
		const result = await CreditAutoTopUp.updateOne(
			{ _id: accountId, "attempt.id": attempt.id },
			{
				$set: {
					attempt: null,
					creditedBefore: attempt.creditedUnits,
					lastTopUpAt: at,
				},
			}
		).exec();
		return result.modifiedCount === 1;
	}

	async pause(
		accountId: string,
		reason: AutoTopUpPauseReason,
		agreedBefore: Date
	): Promise<void> {
		await CreditAutoTopUp.updateOne(
			{ _id: accountId, consentAt: { $lte: agreedBefore }, enabled: true },
			{ $set: { pausedReason: reason } }
		).exec();
	}

	async release(
		accountId: string,
		attempt: TopUpAttempt,
		reason: AutoTopUpPauseReason | null
	): Promise<boolean> {
		const result = await CreditAutoTopUp.updateOne(heldBy(accountId, attempt), {
			$inc: { spentCents: -attempt.priceCents },
			$set: { attempt: null, ...(reason ? { pausedReason: reason } : {}) },
		}).exec();
		return result.modifiedCount === 1;
	}
}
