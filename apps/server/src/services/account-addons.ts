import {
	PrioritySupportAddon,
	type PrioritySupportAddonFields,
} from "@alchemy/db/models/priority-support-addon.model";

/**
 * Account add-ons (add-ons wave: `priority-support`): one record per user
 * and add-on, read by the account routes, the admin lists and the support
 * contact. The mark rule itself is `isPriorityMarked` in
 * `@alchemy/shared/priority-support`; {@link markedFilter} is the same rule
 * as a MongoDB filter.
 */

export type AccountAddonRecord = Pick<
	PrioritySupportAddonFields,
	"addonId" | "paidUntil" | "payWith" | "since" | "status" | "userId"
>;

/** Where account add-on records are kept (MongoDB; a memory store in tests). */
export interface AccountAddonStore {
	find: (userId: string, addonId: string) => Promise<AccountAddonRecord | null>;
	/** Records of an add-on that are marked at `now`, newest first. */
	listMarked: (addonId: string, now: Date) => Promise<AccountAddonRecord[]>;
	/** Which of `userIds` hold the add-on at `now`. */
	markedAmong: (
		addonId: string,
		userIds: readonly string[],
		now: Date
	) => Promise<Set<string>>;
	/** Insert or replace the record of `record.userId` and `record.addonId`. */
	save: (record: AccountAddonRecord) => Promise<void>;
}

/** At most this many accounts in the operators' list. */
export const MARKED_LIST_LIMIT = 500;

/**
 * The mark as a filter: switched on and paid with the plan
 * (`paidUntil: null`), or inside a period paid with credits.
 */
export function markedFilter(addonId: string, now: Date) {
	return {
		$or: [
			{ paidUntil: null, status: "on" as const },
			{ paidUntil: { $gt: now } },
		],
		addonId,
	};
}

function toRecord(row: PrioritySupportAddonFields): AccountAddonRecord {
	return {
		addonId: row.addonId,
		paidUntil: row.paidUntil ?? null,
		payWith: row.payWith,
		since: row.since,
		status: row.status,
		userId: row.userId,
	};
}

export class MongoAccountAddonStore implements AccountAddonStore {
	async find(
		userId: string,
		addonId: string
	): Promise<AccountAddonRecord | null> {
		const row = await PrioritySupportAddon.findOne({ addonId, userId })
			.lean<PrioritySupportAddonFields>()
			.exec();
		return row ? toRecord(row) : null;
	}

	async listMarked(addonId: string, now: Date): Promise<AccountAddonRecord[]> {
		const rows = await PrioritySupportAddon.find(markedFilter(addonId, now))
			.sort({ since: -1 })
			.limit(MARKED_LIST_LIMIT)
			.lean<PrioritySupportAddonFields[]>()
			.exec();
		return rows.map(toRecord);
	}

	async markedAmong(
		addonId: string,
		userIds: readonly string[],
		now: Date
	): Promise<Set<string>> {
		const unique = [...new Set(userIds)];
		if (unique.length === 0) {
			return new Set();
		}
		const rows = await PrioritySupportAddon.find({
			...markedFilter(addonId, now),
			userId: { $in: unique },
		})
			.select({ userId: 1 })
			.lean<Pick<PrioritySupportAddonFields, "userId">[]>()
			.exec();
		return new Set(rows.map((row) => row.userId));
	}

	async save(record: AccountAddonRecord): Promise<void> {
		await PrioritySupportAddon.updateOne(
			{ addonId: record.addonId, userId: record.userId },
			{
				$set: {
					paidUntil: record.paidUntil,
					payWith: record.payWith,
					since: record.since,
					status: record.status,
				},
			},
			{ upsert: true }
		).exec();
	}
}
