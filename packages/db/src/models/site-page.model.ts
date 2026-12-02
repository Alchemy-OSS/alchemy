import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

/** One Markdown page of a community website (`site`). */
export interface SitePageFields {
	/** Markdown source, exactly as the owner wrote it. It is only ever shown after rendering. */
	body: string;
	createdAt: Date;
	/** Listed in the site's navigation. */
	inNav: boolean;
	/** Position in the navigation (ascending). */
	order: number;
	serverId: Types.ObjectId;
	siteId: Types.ObjectId;
	/** URL part (`/<slug>`); `index` is the home page. Unique per site. */
	slug: string;
	title: string;
	updatedAt: Date;
}

const sitePageSchema = new Schema<SitePageFields>(
	{
		body: { default: "", type: String },
		inNav: { default: true, type: Boolean },
		order: { default: 0, type: Number },
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
		},
		siteId: { ref: "Site", required: true, type: Schema.Types.ObjectId },
		slug: { required: true, type: String },
		title: { required: true, type: String },
	},
	{ collection: "site_page", timestamps: true }
);

sitePageSchema.index({ siteId: 1, slug: 1 }, { unique: true });
sitePageSchema.index({ siteId: 1, order: 1 });

export type SitePageDoc = HydratedDocument<SitePageFields>;

export const SitePage: Model<SitePageFields> =
	(mongoose.models.SitePage as Model<SitePageFields> | undefined) ??
	mongoose.model<SitePageFields>("SitePage", sitePageSchema);
