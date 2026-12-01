import type {
	PriceWatchStatus,
	WatchState,
} from "@alchemy/shared/price-watch/evaluate";
import type { PriceItem } from "@alchemy/shared/price-watch/items";
import type {
	LineChange,
	PriceSet,
	PriceSetProblem,
} from "@alchemy/shared/price-watch/lines";
import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Price watch: one run of the Hetzner price watch (every 6 hours). Keeps
 * the fetched price set (also when it was not trusted), its diff against
 * the last trusted set, the ECB rate, every item's cost, price and margin,
 * the pause list and the state the next run continues from. The newest
 * snapshot is the watch's current state.
 */
export interface PriceSnapshotFields {
	at: Date;
	/** The live price book version the margins were computed at. */
	bookVersion: number;
	changes: LineChange[];
	fetchError: string | null;
	/** This run's Hetzner set (currency + lines), null when the fetch failed. */
	fetched: PriceSet | null;
	fx: {
		aboveBuffer: boolean;
		date: string | null;
		error: string | null;
		live: number | null;
		used: number;
	};
	/** Every item with its cost, price and margin. */
	items: PriceItem[];
	paused: string[];
	/** Sanity problems of the fetched set. */
	problems: PriceSetProblem[];
	/** The price book version this run published, if any. */
	publishedVersion: number | null;
	/** The last run that fetched (a re-cost after a version goes live keeps it). */
	ranAt: Date;
	/** What the next run continues from. */
	state: WatchState;
	status: PriceWatchStatus;
}

const priceSnapshotSchema = new Schema<PriceSnapshotFields>(
	{
		at: { required: true, type: Date },
		bookVersion: { required: true, type: Number },
		changes: { default: () => [], type: Schema.Types.Mixed },
		fetchError: { default: null, type: String },
		fetched: { default: null, type: Schema.Types.Mixed },
		fx: { required: true, type: Schema.Types.Mixed },
		items: { default: () => [], type: Schema.Types.Mixed },
		paused: { default: [], type: [String] },
		problems: { default: () => [], type: Schema.Types.Mixed },
		publishedVersion: { default: null, type: Number },
		ranAt: { required: true, type: Date },
		state: { required: true, type: Schema.Types.Mixed },
		status: { required: true, type: String },
	},
	{ collection: "price_snapshots", minimize: false, versionKey: false }
);

priceSnapshotSchema.index({ at: -1 });

export const PriceSnapshot: Model<PriceSnapshotFields> =
	(mongoose.models.PriceSnapshot as Model<PriceSnapshotFields> | undefined) ??
	mongoose.model<PriceSnapshotFields>("PriceSnapshot", priceSnapshotSchema);
