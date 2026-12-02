import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

import type { CustomDomainFields } from "./game-server.model";

const { Schema } = mongoose;

/** An operator took the site offline (the public site answers 451). */
export interface SiteTakedownFields {
	at: Date;
	/** Operator email. */
	by: string;
	reason: string | null;
}

/**
 * The community website of a game server (add-on `website`): one per
 * server, deleted with it. Pages are in `site_page`, file records in
 * `site_file`, file bytes in the public file store under
 * `sites/<serverId>/`.
 */
export interface SiteFields {
	/** Theme accent colour, `#rrggbb`. */
	accent: string;
	createdAt: Date;
	/**
	 * Custom domains. Several sites may hold the same host while it is
	 * unverified; only the one whose TXT record matches becomes `verified`,
	 * and only a verified host is ever served.
	 */
	customDomains: CustomDomainFields[];
	/** Address label, `<label>.<SITES_DNS_ZONE>`; unique across sites. */
	label: string;
	/** How the add-on is paid ("plan" or "credits"). */
	payWith: string;
	/** False: switched off by the owner. */
	published: boolean;
	serverId: Types.ObjectId;
	tagline: string;
	takedown: SiteTakedownFields | null;
	title: string;
	updatedAt: Date;
	/** Owner of the server when the site was created. */
	userId: string;
}

const siteDomainSchema = new Schema<CustomDomainFields>(
	{
		createdAt: { default: Date.now, type: Date },
		failures: { default: 0, type: Number },
		host: { required: true, type: String },
		lastCheckedAt: { default: null, type: Date },
		lastError: { default: null, type: String },
		status: { default: "pending", type: String },
		verifiedAt: { default: null, type: Date },
		verifyToken: { required: true, type: String },
	},
	{ _id: false }
);

const siteSchema = new Schema<SiteFields>(
	{
		accent: { required: true, type: String },
		customDomains: { default: () => [], type: [siteDomainSchema] },
		label: { required: true, type: String },
		payWith: { default: "plan", type: String },
		published: { default: true, type: Boolean },
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
		},
		tagline: { default: "", type: String },
		takedown: { default: null, type: Schema.Types.Mixed },
		title: { required: true, type: String },
		userId: { required: true, type: String },
	},
	{ collection: "site", timestamps: true }
);

/** One site per server. */
siteSchema.index({ serverId: 1 }, { unique: true });
/** One site per address label (the public site looks sites up by it). */
siteSchema.index({ label: 1 }, { unique: true });
/** The public site looks custom domains up by host. Not unique: see `customDomains`. */
siteSchema.index({ "customDomains.host": 1 }, { sparse: true });

export type SiteDoc = HydratedDocument<SiteFields>;

export const Site: Model<SiteFields> =
	(mongoose.models.Site as Model<SiteFields> | undefined) ??
	mongoose.model<SiteFields>("Site", siteSchema);
