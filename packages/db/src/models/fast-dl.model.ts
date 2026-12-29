import type { FastDlSkipReason } from "@alchemy/shared/fastdl";
import mongoose, { type Model, type Types } from "mongoose";

const { Schema } = mongoose;

/** One published file. */
export interface FastDlFile {
	/** `modifiedAt` of the file on the server when it was copied. */
	modifiedAt: number;
	/** Path the game asks for, relative to its own folder (`maps/arena.bsp`). */
	name: string;
	/** Path on the server, relative to the data folder. */
	source: string;
	sourceSize: number;
	/** Path in the public store (`maps/arena.bsp.bz2`). */
	storedAs: string;
	storedBytes: number;
}

export interface FastDlSkippedFile {
	path: string;
	reason: FastDlSkipReason;
}

/**
 * FastDL of one Source game server (issue #81): whether it is on, the
 * public key in its address and what is published. Kept until every public
 * copy is gone, also after the server itself is.
 */
export interface FastDlFields {
	_id: Types.ObjectId;
	/** The server.cfg our lines are in; null when they are in none. */
	configPath: string | null;
	/** Something changed since the last run started: run again. */
	dirty: boolean;
	enabled: boolean;
	files: FastDlFile[];
	/** Random part of the public address. */
	key: string;
	/** Plain words for the owner. */
	lastError: string | null;
	lastSyncAt: Date | null;
	/** The run that owns this record until `leaseUntil`. */
	leaseId: string | null;
	leaseUntil: Date | null;
	/** The server was deleted: remove the files, then this record. */
	serverGone: boolean;
	serverId: Types.ObjectId;
	skipped: FastDlSkippedFile[];
	skippedCount: number;
	/** A run changed the store and did not finish: compare the store with `files`. */
	storeUnsure: boolean;
}

const fileSchema = new Schema<FastDlFile>(
	{
		modifiedAt: { required: true, type: Number },
		name: { required: true, type: String },
		source: { required: true, type: String },
		sourceSize: { required: true, type: Number },
		storedAs: { required: true, type: String },
		storedBytes: { required: true, type: Number },
	},
	{ _id: false }
);

const skippedSchema = new Schema<FastDlSkippedFile>(
	{
		path: { required: true, type: String },
		reason: { required: true, type: String },
	},
	{ _id: false }
);

const fastDlSchema = new Schema<FastDlFields>(
	{
		configPath: { default: null, type: String },
		dirty: { default: false, type: Boolean },
		enabled: { default: false, type: Boolean },
		files: { default: [], type: [fileSchema] },
		key: { required: true, type: String },
		lastError: { default: null, type: String },
		lastSyncAt: { default: null, type: Date },
		leaseId: { default: null, type: String },
		leaseUntil: { default: null, type: Date },
		serverGone: { default: false, type: Boolean },
		serverId: { required: true, type: Schema.Types.ObjectId },
		skipped: { default: [], type: [skippedSchema] },
		skippedCount: { default: 0, type: Number },
		storeUnsure: { default: false, type: Boolean },
	},
	{ collection: "fast_dl", versionKey: false }
);

fastDlSchema.index({ serverId: 1 }, { name: "serverId_unique", unique: true });
fastDlSchema.index({ key: 1 }, { name: "key_unique", unique: true });

export const FastDl: Model<FastDlFields> =
	(mongoose.models.FastDl as Model<FastDlFields> | undefined) ??
	mongoose.model<FastDlFields>("FastDl", fastDlSchema);
