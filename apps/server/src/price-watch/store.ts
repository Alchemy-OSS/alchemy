import {
	PriceBookVersion,
	type PriceBookVersionFields,
} from "@alchemy/db/models/price-book.model";
import {
	PriceSnapshot,
	type PriceSnapshotFields,
} from "@alchemy/db/models/price-snapshot.model";
import { type PriceBook, PriceBookSchema } from "@alchemy/shared/price-book";

/**
 * Where the price watch keeps its runs and price book versions. The job
 * talks to this interface only, so its tests run on an in-memory copy;
 * {@link mongoPriceWatchStore} is the MongoDB one.
 */

export type SnapshotRecord = PriceSnapshotFields;

export type BookChange = PriceBookVersionFields["changes"][number];

export type BookPolarState = PriceBookVersionFields["polar"];

/** One published price book version with its Polar and notice state. */
export interface BookRecord {
	book: PriceBook;
	changes: BookChange[];
	noticesCreatedAt: Date | null;
	noticesSent: number;
	polar: BookPolarState;
}

export type BookPatch = Partial<
	Pick<BookRecord, "noticesCreatedAt" | "noticesSent" | "polar">
>;

export interface PriceWatchStore {
	/** Live versions whose notices were not created yet, oldest first. */
	awaitingNotices: () => Promise<BookRecord[]>;
	/** Versions newest first (at most `limit`). */
	books: (limit: number) => Promise<BookRecord[]>;
	latestSnapshot: () => Promise<SnapshotRecord | null>;
	/** The newest live version below `version`; null: the seed. */
	liveBefore: (version: number) => Promise<BookRecord | null>;
	/** The newest version that is live in Polar; null: the seed. */
	liveBook: () => Promise<BookRecord | null>;
	/** The newest version above the live one still waiting for Polar. */
	pendingBook: () => Promise<BookRecord | null>;
	/** Store a new version. False when the version already exists. */
	publishBook: (record: BookRecord) => Promise<boolean>;
	saveSnapshot: (snapshot: SnapshotRecord) => Promise<void>;
	/** Mark pending versions below `version` superseded (a newer one went live). */
	supersedePending: (version: number) => Promise<void>;
	updateBook: (version: number, patch: BookPatch) => Promise<void>;
}

function toRecord(doc: PriceBookVersionFields): BookRecord {
	return {
		book: PriceBookSchema.parse({
			addons: doc.addons,
			plans: doc.plans,
			publishedAt: new Date(doc.publishedAt).toISOString(),
			version: doc.version,
		}),
		changes: doc.changes,
		noticesCreatedAt: doc.noticesCreatedAt ?? null,
		noticesSent: doc.noticesSent,
		polar: {
			attemptedAt: doc.polar.attemptedAt ?? null,
			attempts: doc.polar.attempts,
			lastError: doc.polar.lastError,
			status: doc.polar.status,
			syncedAt: doc.polar.syncedAt,
		},
	};
}

const DUPLICATE_KEY = 11_000;
const LIVE = { "polar.status": "live" } as const;

/** The MongoDB store (`price_snapshots`, `price_books`). */
export const mongoPriceWatchStore: PriceWatchStore = {
	async awaitingNotices() {
		const docs = await PriceBookVersion.find({
			...LIVE,
			noticesCreatedAt: null,
		})
			.sort({ version: 1 })
			.lean()
			.exec();
		return docs.map(toRecord);
	},
	async books(limit) {
		const docs = await PriceBookVersion.find()
			.sort({ version: -1 })
			.limit(limit)
			.lean()
			.exec();
		return docs.map(toRecord);
	},
	async latestSnapshot() {
		return await PriceSnapshot.findOne().sort({ at: -1 }).lean().exec();
	},
	async liveBefore(version) {
		const doc = await PriceBookVersion.findOne({
			...LIVE,
			version: { $lt: version },
		})
			.sort({ version: -1 })
			.lean()
			.exec();
		return doc ? toRecord(doc) : null;
	},
	async liveBook() {
		const doc = await PriceBookVersion.findOne(LIVE)
			.sort({ version: -1 })
			.lean()
			.exec();
		return doc ? toRecord(doc) : null;
	},
	async pendingBook() {
		const live = await PriceBookVersion.findOne(LIVE)
			.sort({ version: -1 })
			.select({ version: 1 })
			.lean()
			.exec();
		const doc = await PriceBookVersion.findOne({
			"polar.status": "pending",
			version: { $gt: live?.version ?? 0 },
		})
			.sort({ version: -1 })
			.lean()
			.exec();
		return doc ? toRecord(doc) : null;
	},
	async publishBook(record) {
		try {
			await PriceBookVersion.create({
				addons: record.book.addons,
				changes: record.changes,
				noticesCreatedAt: record.noticesCreatedAt,
				noticesSent: record.noticesSent,
				plans: record.book.plans,
				polar: record.polar,
				publishedAt: new Date(record.book.publishedAt),
				version: record.book.version,
			});
			return true;
		} catch (error) {
			if ((error as { code?: unknown } | null)?.code === DUPLICATE_KEY) {
				return false;
			}
			throw error;
		}
	},
	async saveSnapshot(snapshot) {
		await PriceSnapshot.create(snapshot);
	},
	async supersedePending(version) {
		await PriceBookVersion.updateMany(
			{ "polar.status": "pending", version: { $lt: version } },
			{ $set: { "polar.status": "superseded" } }
		).exec();
	},
	async updateBook(version, patch) {
		await PriceBookVersion.updateOne({ version }, { $set: patch }).exec();
	},
};
