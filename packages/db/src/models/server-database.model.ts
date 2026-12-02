import mongoose, { type Model, type Types } from "mongoose";

const { Schema } = mongoose;

/** Outside access of an engine (off by default; see `@alchemy/shared/databases`). */
export interface ServerDatabaseOutsideAccess {
	/** IPv4 or IPv6 addresses or CIDR ranges that may connect when on. */
	allowList: string[];
	enabled: boolean;
}

/**
 * A database of a game server (databases add-on). The engine and the data
 * live on the server's own VM; this record only names the database. It
 * never holds a password: a password is returned once by create and by
 * rotate-password and is not stored anywhere on the control plane.
 */
export interface ServerDatabaseFields {
	_id: Types.ObjectId;
	createdAt: Date;
	/** User who created it; null for system actions. */
	createdBy: string | null;
	/** "mysql" | "postgres" | "redis". */
	engine: string;
	name: string;
	outsideAccess: ServerDatabaseOutsideAccess;
	serverId: Types.ObjectId;
	updatedAt: Date;
	/** The database's user name on the engine. */
	user: string;
}

const outsideAccessSchema = new Schema<ServerDatabaseOutsideAccess>(
	{
		allowList: { default: [], type: [String] },
		enabled: { default: false, type: Boolean },
	},
	{ _id: false }
);

const serverDatabaseSchema = new Schema<ServerDatabaseFields>(
	{
		createdBy: { default: null, type: String },
		engine: { required: true, type: String },
		name: { required: true, type: String },
		outsideAccess: {
			default: () => ({ allowList: [], enabled: false }),
			type: outsideAccessSchema,
		},
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
		},
		user: { required: true, type: String },
	},
	{ collection: "server_database", timestamps: true }
);

// Key order matters (equality first): one name per engine per server.
serverDatabaseSchema.index(
	{ serverId: 1, engine: 1, name: 1 },
	{ unique: true }
);

export const ServerDatabase: Model<ServerDatabaseFields> =
	(mongoose.models.ServerDatabase as Model<ServerDatabaseFields> | undefined) ??
	mongoose.model<ServerDatabaseFields>("ServerDatabase", serverDatabaseSchema);
