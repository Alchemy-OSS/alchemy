import {
	NODE_ERROR_CODES,
	NODE_KINDS,
	NODE_PROVIDERS,
	NODE_STATUSES,
	NODE_WORKLOAD_STATES,
	type NodeErrorCode,
	type NodeKind,
	type NodeLimitHit,
	type NodeLimits,
	type NodePort,
	type NodeProvider,
	type NodeStatus,
	type NodeUsage,
	type NodeWorkloadState,
} from "@alchemy/shared/nodes";
import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

/** A sidecar of a stored workload (its env is inside the workload's sealed env). */
export interface NodeSidecarFields {
	args: string[];
	image: string;
	name: string;
}

/**
 * The workload of a Ryu node. The env of the main container and of the
 * sidecars is one sealed JSON value (`sealedEnv`, the server's secret box):
 * it is opened only to send it to the node's agent and set to null when
 * the node is released.
 */
export interface NodeWorkloadFields {
	dataPath: string;
	/** Bumped on every image change; the agent's reports name theirs. */
	generation: number;
	healthPath: string;
	/** First passing health check of the current generation (agent's clock). */
	healthyAt: Date | null;
	/** First TLS handshake the agent completed on the node's HTTPS name since the VM came up. */
	httpsReadyAt: Date | null;
	image: string;
	port: number;
	restarts: number;
	/** `{ env, sidecars: { <name>: env } }` sealed; null once released. */
	sealedEnv: string | null;
	sidecars: NodeSidecarFields[];
	/** When the current generation was handed over (the workload deadline counts from here). */
	since: Date | null;
	state: NodeWorkloadState;
}

/**
 * A general node (`@alchemy/shared/nodes`): one cloud VM that runs the
 * Alchemy agent. Ryu nodes are stored here by the internal node API; the
 * record outlives the VM (status `released`) so a replayed idempotency key
 * answers with the same node.
 */
export interface NodeFields {
	/** The caller's account the node belongs to (counts against its cap). */
	accountId: string;
	/** When the node's agent first opened its tunnel since the last (re)start. */
	agentConnectedAt: Date | null;
	/** Last frame from the node's agent (its heartbeat). */
	agentLastSeenAt: Date | null;
	/** sha256 of the node's agent token (the plain token only goes to the VM). */
	agentTokenHash: string | null;
	createdAt: Date;
	/** Whether the control plane holds a DNS record for `hostname` (removed before the node's address is released). */
	dnsRecord: boolean;
	/** Last failure, safe to show to the caller (never cloud or workload secrets). */
	error: string | null;
	errorCode: NodeErrorCode | null;
	/** The node's HTTPS name (`<id>.<NODE_HTTPS_DOMAIN>` at request time); null: none. */
	hostname: string | null;
	/** Caller-chosen key of the request that created the node. */
	idempotencyKey: string;
	ipv4: string | null;
	kind: NodeKind;
	limitHit: NodeLimitHit;
	/** Effective caps of the workload; null without one. */
	limits: NodeLimits | null;
	ports: NodePort[];
	provider: NodeProvider;
	readyAt: Date | null;
	region: string;
	releasedAt: Date | null;
	/** Canonical JSON of the request body (a replay must match it). */
	requestHash: string;
	/** When the VM last came up (creation or start); the agent deadline counts from here. */
	runningSince: Date | null;
	/** Name of the internal API key that requested the node (`ryu`). */
	service: string;
	size: string;
	status: NodeStatus;
	/** Caller tags, copied onto every cloud resource of the node. */
	tags: Record<string, string>;
	updatedAt: Date;
	usage: NodeUsage | null;
	workload: NodeWorkloadFields | null;
}

const portSchema = new Schema<NodePort>(
	{
		port: { required: true, type: Number },
		protocol: { enum: ["tcp", "udp"], required: true, type: String },
	},
	{ _id: false }
);

const limitsSchema = new Schema<NodeLimits>(
	{
		cpuPercent: { required: true, type: Number },
		egressGbPerMonth: { required: true, type: Number },
		egressMbps: { required: true, type: Number },
		memoryMb: { required: true, type: Number },
	},
	{ _id: false }
);

const usageSchema = new Schema<NodeUsage>(
	{
		cpuSecondsLast24h: { default: 0, type: Number },
		egressBytesThisMonth: { default: 0, type: Number },
	},
	{ _id: false }
);

const sidecarSchema = new Schema<NodeSidecarFields>(
	{
		args: { default: [], type: [String] },
		image: { required: true, type: String },
		name: { required: true, type: String },
	},
	{ _id: false }
);

const workloadSchema = new Schema<NodeWorkloadFields>(
	{
		dataPath: { required: true, type: String },
		generation: { default: 0, type: Number },
		healthPath: { required: true, type: String },
		healthyAt: { default: null, type: Date },
		httpsReadyAt: { default: null, type: Date },
		image: { required: true, type: String },
		port: { required: true, type: Number },
		restarts: { default: 0, type: Number },
		sealedEnv: { default: null, type: String },
		sidecars: { default: [], type: [sidecarSchema] },
		since: { default: null, type: Date },
		state: { default: "pending", enum: NODE_WORKLOAD_STATES, type: String },
	},
	{ _id: false }
);

const nodeSchema = new Schema<NodeFields>(
	{
		accountId: { required: true, type: String },
		agentConnectedAt: { default: null, type: Date },
		agentLastSeenAt: { default: null, type: Date },
		agentTokenHash: { default: null, type: String },
		dnsRecord: { default: false, type: Boolean },
		error: { default: null, type: String },
		errorCode: {
			default: null,
			enum: [...NODE_ERROR_CODES, null],
			type: String,
		},
		hostname: { default: null, type: String },
		idempotencyKey: { required: true, type: String },
		ipv4: { default: null, type: String },
		kind: { enum: NODE_KINDS, required: true, type: String },
		limitHit: { default: null, enum: ["egress", null], type: String },
		limits: { default: null, type: limitsSchema },
		ports: { default: [], type: [portSchema] },
		provider: { enum: NODE_PROVIDERS, required: true, type: String },
		readyAt: { default: null, type: Date },
		region: { required: true, type: String },
		releasedAt: { default: null, type: Date },
		requestHash: { required: true, type: String },
		runningSince: { default: null, type: Date },
		service: { required: true, type: String },
		size: { required: true, type: String },
		status: { default: "requested", enum: NODE_STATUSES, type: String },
		tags: { default: {}, type: Schema.Types.Mixed },
		usage: { default: null, type: usageSchema },
		workload: { default: null, type: workloadSchema },
	},
	{ collection: "node", minimize: false, timestamps: true }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
/** One node per (service, idempotency key): the idempotent create. */
nodeSchema.index({ service: 1, idempotencyKey: 1 }, { unique: true });
/** The per-account cap and the account's node list. */
nodeSchema.index({ service: 1, accountId: 1, status: 1 });
/** The per-service cap. */
nodeSchema.index({ service: 1, status: 1 });
/** The boot sweep (nodes left mid-operation) and the deadline sweep. */
nodeSchema.index({ status: 1, updatedAt: 1 });

export type NodeDoc = HydratedDocument<NodeFields>;
export type NodeLean = NodeFields & { _id: Types.ObjectId };

export const Node: Model<NodeFields> =
	(mongoose.models.Node as Model<NodeFields> | undefined) ??
	mongoose.model<NodeFields>("Node", nodeSchema);
