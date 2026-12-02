import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

/**
 * The record of one uploaded file of a community website. The bytes are in
 * the public file store at `sites/<serverId>/<name>`; how the file is sent
 * (inline image or download) is decided from `name` alone when it is served.
 */
export interface SiteFileFields {
	createdAt: Date;
	/** Stored name: one safe path segment (`isValidSiteFileName`). Unique per site. */
	name: string;
	serverId: Types.ObjectId;
	siteId: Types.ObjectId;
	sizeBytes: number;
	updatedAt: Date;
	/** User that uploaded it. */
	uploadedBy: string | null;
}

const siteFileSchema = new Schema<SiteFileFields>(
	{
		name: { required: true, type: String },
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
		},
		siteId: { ref: "Site", required: true, type: Schema.Types.ObjectId },
		sizeBytes: { default: 0, min: 0, type: Number },
		uploadedBy: { default: null, type: String },
	},
	{ collection: "site_file", timestamps: true }
);

siteFileSchema.index({ siteId: 1, name: 1 }, { unique: true });

export type SiteFileDoc = HydratedDocument<SiteFileFields>;

export const SiteFile: Model<SiteFileFields> =
	(mongoose.models.SiteFile as Model<SiteFileFields> | undefined) ??
	mongoose.model<SiteFileFields>("SiteFile", siteFileSchema);
