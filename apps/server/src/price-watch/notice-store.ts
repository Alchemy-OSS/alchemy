import {
	PriceNotice,
	type PriceNoticeFields,
	type PriceNoticeStatus,
} from "@alchemy/db/models/price-notice.model";

/**
 * Where price notices live. The notice logic talks to this interface
 * only (an in-memory copy in tests); {@link mongoNoticeStore} is the
 * MongoDB one (`price_notices`).
 */

export type NoticeRecord = PriceNoticeFields & { id: string };

export type NewNotice = Pick<
	PriceNoticeFields,
	| "bookVersion"
	| "lines"
	| "productKey"
	| "serverId"
	| "subscriptionId"
	| "userId"
>;

/** How far ahead notified notices are read (a month plus a day). */
const NOTIFIED_LOOKAHEAD_MS = 32 * 24 * 60 * 60_000;
const DUE_BATCH = 200;
const DUPLICATE_KEY = 11_000;

export interface NoticeStore {
	/** Status counts (operator view). */
	counts: () => Promise<Record<string, number>>;
	/**
	 * Notices with work at `now`: pending ones, notified ones whose renewal
	 * is at most a month and a day away, scheduled ones whose renewal passed.
	 */
	due: (now: Date) => Promise<NoticeRecord[]>;
	/** Store a pending notice; false when one exists for that subscription and version. */
	insert: (notice: NewNotice, now: Date) => Promise<boolean>;
	/** Notices of a subscription not sent to Polar yet (pending, notified). */
	open: (subscriptionId: string) => Promise<NoticeRecord[]>;
	update: (
		id: string,
		patch: Partial<Omit<PriceNoticeFields, "createdAt">>
	) => Promise<void>;
}

const OPEN: PriceNoticeStatus[] = ["pending", "notified"];

function toRecord(doc: PriceNoticeFields & { _id: unknown }): NoticeRecord {
	const { _id, ...fields } = doc;
	return { ...fields, id: String(_id) };
}

export const mongoNoticeStore: NoticeStore = {
	async counts() {
		const rows = await PriceNotice.aggregate<{ _id: string; count: number }>([
			{ $group: { _id: "$status", count: { $sum: 1 } } },
		]).exec();
		return Object.fromEntries(rows.map((row) => [row._id, row.count]));
	},
	async due(now) {
		const docs = await PriceNotice.find({
			$or: [
				{ status: "pending" },
				{
					effectiveAt: {
						$lte: new Date(now.getTime() + NOTIFIED_LOOKAHEAD_MS),
					},
					status: "notified",
				},
				{ effectiveAt: { $lte: now }, status: "scheduled" },
			],
		})
			.sort({ createdAt: 1 })
			.limit(DUE_BATCH)
			.lean()
			.exec();
		return docs.map(toRecord);
	},
	async insert(notice, now) {
		try {
			await PriceNotice.create({ ...notice, createdAt: now });
			return true;
		} catch (error) {
			if ((error as { code?: unknown } | null)?.code === DUPLICATE_KEY) {
				return false;
			}
			throw error;
		}
	},
	async open(subscriptionId) {
		const docs = await PriceNotice.find({
			status: { $in: OPEN },
			subscriptionId,
		})
			.lean()
			.exec();
		return docs.map(toRecord);
	},
	async update(id, patch) {
		await PriceNotice.updateOne({ _id: id }, { $set: patch }).exec();
	},
};
