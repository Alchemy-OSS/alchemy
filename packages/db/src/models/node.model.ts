import {
	NODE_KINDS,
	NODE_PROVIDERS,
	NODE_STATUSES,
	type NodeKind,
	type NodePort,
	type NodeProvider,
	type NodeStatus,
} from "@alchemy/shared/nodes";
import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

/**
 * A general node (`@alchemy/shared/nodes`): one cloud VM that runs the
 * Alchemy agent. Ryu nodes are stored here by the internal node API; the
 * record outlives the VM (status `released`) so a replayed idempotency key
 * answers with the same node.
 */
export interface NodeFields {
	/** The caller's account the node belongs to (counts against its cap). */
	accountId: string;
	/** When the node's agent last opened its tunnel (null until it has). */
	agentConnectedAt: Date | null;
	/** sha256 of the node's agent token (the plain token only goes to the VM). */
	agentTokenHash: string | null;
	createdAt: Date;
	/** Last provisioning or release failure, safe to show to the caller. */
	error: string | null;
	/** Caller-chosen key of the request that created the node. */
	idempotencyKey: string;
	ipv4: string | null;
	kind: NodeKind;
	ports: NodePort[];
	provider: NodeProvider;
	readyAt: Date | null;
	region: string;
	releasedAt: Date | null;
	/** Canonical JSON of the request body (a replay must match it). */
	requestHash: string;
	/** Name of the internal API key that requested the node (`ryu`). */
	service: string;
	size: string;
	status: NodeStatus;
	updatedAt: Date;
}

const portSchema = new Schema<NodePort>(
	{
		port: { required: true, type: Number },
		protocol: { enum: ["tcp", "udp"], required: true, type: String },
	},
	{ _id: false }
);

const nodeSchema = new Schema<NodeFields>(
	{
		accountId: { required: true, type: String },
		agentConnectedAt: { default: null, type: Date },
		agentTokenHash: { default: null, type: String },
		error: { default: null, type: String },
		idempotencyKey: { required: true, type: String },
		ipv4: { default: null, type: String },
		kind: { enum: NODE_KINDS, required: true, type: String },
		ports: { default: [], type: [portSchema] },
		provider: { enum: NODE_PROVIDERS, required: true, type: String },
		readyAt: { default: null, type: Date },
		region: { required: true, type: String },
		releasedAt: { default: null, type: Date },
		requestHash: { required: true, type: String },
		service: { required: true, type: String },
		size: { required: true, type: String },
		status: { default: "requested", enum: NODE_STATUSES, type: String },
	},
	{ collection: "node", timestamps: true }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
/** One node per (service, idempotency key): the idempotent create. */
nodeSchema.index({ service: 1, idempotencyKey: 1 }, { unique: true });
/** The per-account cap and the account's node list. */
nodeSchema.index({ service: 1, accountId: 1, status: 1 });
/** The boot sweep: nodes left mid-operation by a stopped API. */
nodeSchema.index({ status: 1, updatedAt: 1 });

export type NodeDoc = HydratedDocument<NodeFields>;
export type NodeLean = NodeFields & { _id: Types.ObjectId };

export const Node: Model<NodeFields> =
	(mongoose.models.Node as Model<NodeFields> | undefined) ??
	mongoose.model<NodeFields>("Node", nodeSchema);
