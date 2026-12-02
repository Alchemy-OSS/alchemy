import {
	AiDailySpend,
	type AiDailySpendFields,
} from "@alchemy/db/models/ai-daily-spend.model";

import type { DailySpendRecord, DailySpendStore } from "./daily-spend-store";
import type { Hold } from "./holds";
import { ensureDocument } from "./mongo-ensure";

const NEW_DAY = { alertedAt: null, spentMicroUsd: 0 };

/** The AI daily spend store on MongoDB (`ai_daily_spend`). */
export class MongoDailySpendStore implements DailySpendStore {
	async get(day: string): Promise<DailySpendRecord | null> {
		const doc = await AiDailySpend.findById(day)
			.lean<AiDailySpendFields>()
			.exec();
		return doc
			? {
					alertedAt: doc.alertedAt ?? null,
					day: doc._id,
					holds: doc.holds ?? [],
					spentMicroUsd: doc.spentMicroUsd ?? 0,
				}
			: null;
	}

	async reserve(
		day: string,
		hold: Hold,
		capMicroUsd: number
	): Promise<boolean> {
		await ensureDocument(AiDailySpend, day, NEW_DAY);
		const result = await AiDailySpend.updateOne(
			{
				_id: day,
				$expr: {
					$lte: [
						{
							$add: ["$spentMicroUsd", { $sum: "$holds.amount" }, hold.amount],
						},
						capMicroUsd,
					],
				},
			},
			{ $push: { holds: hold } }
		).exec();
		return result.modifiedCount === 1;
	}

	async settle(day: string, holdId: string, microUsd: number): Promise<void> {
		await ensureDocument(AiDailySpend, day, NEW_DAY);
		await AiDailySpend.updateOne(
			{ _id: day },
			{ $inc: { spentMicroUsd: microUsd }, $pull: { holds: { id: holdId } } }
		).exec();
	}

	async dropExpiredHolds(day: string, before: Date): Promise<void> {
		await AiDailySpend.updateOne(
			{ _id: day, "holds.at": { $lt: before } },
			{ $pull: { holds: { at: { $lt: before } } } }
		).exec();
	}

	async markAlerted(day: string, at: Date): Promise<boolean> {
		await ensureDocument(AiDailySpend, day, NEW_DAY);
		const result = await AiDailySpend.updateOne(
			{ _id: day, alertedAt: null },
			{ $set: { alertedAt: at } }
		).exec();
		return result.modifiedCount === 1;
	}
}
