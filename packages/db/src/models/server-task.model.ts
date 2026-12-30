import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * A long job of a server that a request started (#150): extracting an
 * archive, a version change after its safety backup. It lets the caller
 * follow the work after the request was answered, shows it to every member
 * after a refresh, and refuses the same work while it runs (`key`).
 */
export interface ServerTaskFields {
	/** The answer the request would have had, for the person who started it. */
	answerBody: string | null;
	answerStatus: number | null;
	error: string | null;
	expiresAt: Date;
	finishedAt: Date | null;
	/** Written every half minute while the API works on it. */
	heartbeatAt: Date;
	/** What may run only once at a time, such as `change:<server id>`. */
	key: string;
	serverId: string;
	startedAt: Date;
	status: "done" | "failed" | "running";
	title: string;
	userId: string;
}

const serverTaskSchema = new Schema<ServerTaskFields>(
	{
		answerBody: { default: null, type: String },
		answerStatus: { default: null, type: Number },
		error: { default: null, type: String },
		expiresAt: { required: true, type: Date },
		finishedAt: { default: null, type: Date },
		heartbeatAt: { required: true, type: Date },
		key: { required: true, type: String },
		serverId: { required: true, type: String },
		startedAt: { required: true, type: Date },
		status: {
			default: "running",
			enum: ["done", "failed", "running"],
			type: String,
		},
		title: { required: true, type: String },
		userId: { required: true, type: String },
	},
	{ collection: "server_tasks", versionKey: false }
);

serverTaskSchema.index(
	{ key: 1 },
	{
		name: "key_running",
		partialFilterExpression: { status: "running" },
		unique: true,
	}
);
serverTaskSchema.index(
	{ serverId: 1, startedAt: -1 },
	{ name: "server_started" }
);
serverTaskSchema.index(
	{ expiresAt: 1 },
	{ expireAfterSeconds: 0, name: "expiresAt_ttl" }
);

export const ServerTask: Model<ServerTaskFields> =
	(mongoose.models.ServerTask as Model<ServerTaskFields> | undefined) ??
	mongoose.model<ServerTaskFields>("ServerTask", serverTaskSchema);
