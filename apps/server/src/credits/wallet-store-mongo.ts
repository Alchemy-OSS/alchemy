import {
	CreditWallet,
	type CreditWalletFields,
} from "@alchemy/db/models/credit-wallet.model";
import {
	WALLET_DEBIT_IDS_KEPT,
	WALLET_RECENT_CHARGES_KEPT,
} from "@alchemy/shared/credits";

import type { Hold } from "./holds";
import { ensureDocument } from "./mongo-ensure";
import {
	type DebitOutcome,
	type DueCharge,
	hasCharge,
	toOutboxCharge,
	type WalletCharge,
	type WalletRecord,
	type WalletStore,
} from "./wallet-store";

/**
 * The {@link maySpend} rule as a filter: fresh cache, Polar's balance above
 * zero, and balance - holds - outbox >= `amount`, checked by the same write
 * that spends, so concurrent requests cannot overspend.
 */
function maySpendFilter(accountId: string, amount: number, freshSince: Date) {
	return {
		_id: accountId,
		$expr: {
			$gte: [
				{
					$subtract: [
						"$balanceMc",
						{ $add: [{ $sum: "$holds.amount" }, { $sum: "$outbox.amount" }] },
					],
				},
				amount,
			],
		},
		balanceMc: { $gt: 0 },
		refreshedAt: { $gte: freshSince },
	};
}

/** The writes that record a charge in the outbox and the recent list. */
function recordCharge(charge: WalletCharge) {
	return {
		$push: {
			outbox: toOutboxCharge(charge),
			recent: { $each: [charge], $slice: -WALLET_RECENT_CHARGES_KEPT },
		},
	};
}

/** Filter part: no charge with this id is recorded yet ({@link hasCharge}). */
function chargeIsNew(chargeId: string) {
	return {
		debitIds: { $ne: chargeId },
		"outbox.id": { $ne: chargeId },
		"recent.id": { $ne: chargeId },
	};
}

/** The writes of a direct debit: the charge, and its id kept for idempotency. */
function recordDebit(charge: WalletCharge) {
	return {
		$push: {
			...recordCharge(charge).$push,
			debitIds: { $each: [charge.id], $slice: -WALLET_DEBIT_IDS_KEPT },
		},
	};
}

function toRecord(doc: CreditWalletFields): WalletRecord {
	return {
		accountId: doc._id,
		balanceMc: doc.balanceMc ?? null,
		debitIds: doc.debitIds ?? [],
		holds: doc.holds ?? [],
		outbox: doc.outbox ?? [],
		recent: doc.recent ?? [],
		refreshedAt: doc.refreshedAt ?? null,
	};
}

/** The wallet store on MongoDB (`credit_wallets`). */
export class MongoWalletStore implements WalletStore {
	async get(accountId: string): Promise<WalletRecord | null> {
		const doc = await CreditWallet.findById(accountId)
			.lean<CreditWalletFields>()
			.exec();
		return doc ? toRecord(doc) : null;
	}

	async saveBalance(
		accountId: string,
		balanceMc: number,
		readAt: Date,
		countedBefore: Date
	): Promise<void> {
		await ensureDocument(CreditWallet, accountId, {
			balanceMc: null,
			refreshedAt: null,
		});
		await CreditWallet.updateOne(
			{
				_id: accountId,
				$or: [{ refreshedAt: null }, { refreshedAt: { $lte: readAt } }],
			},
			{
				$pull: {
					outbox: { sentAt: { $lte: countedBefore, $ne: null } },
				},
				$set: { balanceMc, refreshedAt: readAt },
			}
		).exec();
	}

	async dropExpiredHolds(accountId: string, before: Date): Promise<void> {
		await CreditWallet.updateOne(
			{ _id: accountId, "holds.at": { $lt: before } },
			{ $pull: { holds: { at: { $lt: before } } } }
		).exec();
	}

	async reserve(
		accountId: string,
		hold: Hold,
		freshSince: Date
	): Promise<boolean> {
		const result = await CreditWallet.updateOne(
			maySpendFilter(accountId, hold.amount, freshSince),
			{ $push: { holds: hold } }
		).exec();
		return result.modifiedCount === 1;
	}

	async settle(
		accountId: string,
		holdId: string,
		charge: WalletCharge | null
	): Promise<void> {
		const release = { $pull: { holds: { id: holdId } } };
		if (charge) {
			const result = await CreditWallet.updateOne(
				{ _id: accountId, ...chargeIsNew(charge.id) },
				{ ...release, ...recordCharge(charge) }
			).exec();
			if (result.matchedCount === 1) {
				return;
			}
		}
		await CreditWallet.updateOne({ _id: accountId }, release).exec();
	}

	async debit(
		accountId: string,
		charge: WalletCharge,
		freshSince: Date
	): Promise<DebitOutcome> {
		const result = await CreditWallet.updateOne(
			{
				...maySpendFilter(accountId, charge.amount, freshSince),
				...chargeIsNew(charge.id),
			},
			recordDebit(charge)
		).exec();
		if (result.modifiedCount === 1) {
			return "charged";
		}
		const record = await this.get(accountId);
		return record && hasCharge(record, charge.id) ? "duplicate" : "refused";
	}

	async dueCharges(now: Date, limit: number): Promise<DueCharge[]> {
		const due = {
			$or: [{ nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }],
			sentAt: null,
		};
		const rows = await CreditWallet.aggregate<{
			_id: string;
			outbox: DueCharge["charge"];
		}>([
			{ $match: { outbox: { $elemMatch: due } } },
			{ $unwind: "$outbox" },
			{
				$match: {
					$or: [
						{ "outbox.nextAttemptAt": null },
						{ "outbox.nextAttemptAt": { $lte: now } },
					],
					"outbox.sentAt": null,
				},
			},
			{ $sort: { "outbox.at": 1 } },
			{ $limit: limit },
			{ $project: { _id: 1, outbox: 1 } },
		]).exec();
		return rows.map((row) => ({ accountId: row._id, charge: row.outbox }));
	}

	async markSent(
		accountId: string,
		chargeIds: readonly string[],
		sentAt: Date
	): Promise<void> {
		await CreditWallet.updateOne(
			{ _id: accountId },
			{
				$set: {
					"outbox.$[charge].attempts": 0,
					"outbox.$[charge].lastError": null,
					"outbox.$[charge].nextAttemptAt": null,
					"outbox.$[charge].sentAt": sentAt,
				},
			},
			{ arrayFilters: [{ "charge.id": { $in: [...chargeIds] } }] }
		).exec();
	}

	async markFailed(
		accountId: string,
		chargeId: string,
		error: string,
		nextAttemptAt: Date
	): Promise<void> {
		await CreditWallet.updateOne(
			{ _id: accountId },
			{
				$inc: { "outbox.$[charge].attempts": 1 },
				$set: {
					"outbox.$[charge].lastError": error,
					"outbox.$[charge].nextAttemptAt": nextAttemptAt,
				},
			},
			{ arrayFilters: [{ "charge.id": chargeId }] }
		).exec();
	}

	async dropCharge(accountId: string, chargeId: string): Promise<void> {
		await CreditWallet.updateOne(
			{ _id: accountId },
			{ $pull: { outbox: { id: chargeId } } }
		).exec();
	}
}
