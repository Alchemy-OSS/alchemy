import { z } from "zod";

import { NodeAgentHttpsSchema } from "./node-https";
import { NodeImageSchema } from "./node-image";

export { NODE_IMAGE_PATTERN, NodeImageSchema } from "./node-image";

/**
 * General compute nodes (CEO decision, 8 Dec 2026: Ryu provisions its nodes
 * through Alchemy). A node is one VM that runs the Alchemy agent; its
 * `kind` says what it is for. Game servers stay `GameServer` documents and
 * become nodes only inside the provisioner (the game-only fields are mapped
 * to a node spec there); Ryu nodes are `Node` documents requested through
 * the internal node API (`/internal/nodes/v1`, see the self-hosting docs).
 * A Ryu node can run one workload (a container by digest, up to two
 * sidecars) that its agent gets over the agent tunnel (`NodeAgent*` below).
 */

/** What a node runs. */
export const NODE_KINDS = ["game_server", "ryu_node"] as const;
export const NodeKindSchema = z.enum(NODE_KINDS);
export type NodeKind = z.infer<typeof NodeKindSchema>;

/**
 * Lifecycle of a requested node: `requested` (stored, nothing created
 * yet), `provisioning` (cloud resources being created), `running` (VM
 * up; `agentConnectedAt` is set once its agent dials in), `stopping` and
 * `stopped` (VM deallocated, disk and data kept, no compute billed),
 * `starting` (VM starting again with a fresh agent token), `failed`
 * (`errorCode` and `error` say why; release still cleans up), `releasing`
 * (deletion in progress), `released` (every cloud resource deleted; the
 * record is kept for the idempotency key and the audit trail).
 */
export const NODE_STATUSES = [
	"requested",
	"provisioning",
	"running",
	"stopping",
	"stopped",
	"starting",
	"failed",
	"releasing",
	"released",
] as const;
export const NodeStatusSchema = z.enum(NODE_STATUSES);
export type NodeStatus = z.infer<typeof NodeStatusSchema>;

/** Statuses that count against the account and service caps (all but released). */
export const NODE_LIVE_STATUSES: readonly NodeStatus[] = NODE_STATUSES.filter(
	(status) => status !== "released"
);

/**
 * Cloud providers a node can live on; each is one implementation of the
 * server's node provider interface (apps/server/src/nodes/node-provider.ts).
 */
export const NODE_PROVIDERS = ["azure", "hetzner", "ovh"] as const;
export const NodeProviderSchema = z.enum(NODE_PROVIDERS);
export type NodeProvider = z.infer<typeof NodeProviderSchema>;

/** An IPv4 CIDR (`203.0.113.0/24`) or a single IPv4 address. */
export const IPV4_CIDR =
	/^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/(?:3[0-2]|[12]?\d))?$/;

/**
 * One inbound port of a node. A Ryu node's port is reachable only from
 * the operator's gateway addresses (`AZURE_NODE_INBOUND_SOURCES`), never
 * from the internet: the caller names the port, the config names who may
 * reach it.
 */
export const NodePortSchema = z
	.object({
		port: z.number().int().min(1).max(65_535),
		protocol: z.enum(["tcp", "udp"]),
	})
	.strict();
export type NodePort = z.infer<typeof NodePortSchema>;

/** Ports a node may open to the gateway (SSH stays closed: break-glass is the provider's console). */
export const NODE_MAX_PORTS = 20;

/** A provider's size name in a node request (`Standard_B2ats_v2` on Azure). */
export const NODE_SIZE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/;
/** An Azure VM size name (`Standard_B2ats_v2`). */
export const AZURE_VM_SIZE_PATTERN = /^Standard_[A-Za-z0-9_]{2,40}$/;
/** An Azure region name (`southeastasia`). */
export const AZURE_REGION_PATTERN = /^[a-z][a-z0-9]{2,30}$/;
/** A provider's region name in a node request (`southeastasia` on Azure, `nbg1` on Hetzner, `gra11` on OVH). */
export const NODE_REGION_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;

/** The caller's account a node belongs to (Ryu's account or user id). */
export const NodeAccountIdSchema = z
	.string()
	.min(1)
	.max(128)
	.regex(/^[A-Za-z0-9_.:-]+$/);

/** `Idempotency-Key` header of `POST /internal/nodes/v1/nodes`. */
export const NODE_IDEMPOTENCY_HEADER = "Idempotency-Key";
export const NodeIdempotencyKeySchema = z
	.string()
	.min(8)
	.max(128)
	.regex(/^[A-Za-z0-9_.:-]+$/);

/**
 * Workload env: names, value size and count (the values are secret). One
 * line each (no CR, LF or NUL): the agent hands them to Docker in a
 * root-only env file.
 */
export const NODE_ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;
export const NODE_ENV_MAX_ENTRIES = 32;
export const NODE_ENV_MAX_VALUE_CHARS = 4096;
export const NodeEnvSchema = z
	.record(
		z.string().regex(NODE_ENV_NAME_PATTERN),
		z
			.string()
			.max(NODE_ENV_MAX_VALUE_CHARS)
			.regex(/^[^\r\n\0]*$/, "must be one line")
	)
	.refine((env) => Object.keys(env).length <= NODE_ENV_MAX_ENTRIES, {
		message: `at most ${NODE_ENV_MAX_ENTRIES} entries`,
	});
export type NodeEnv = z.infer<typeof NodeEnvSchema>;

/** An absolute container path without `..` (not `/` itself). */
export const NODE_DATA_PATH_PATTERN = /^(?:\/[A-Za-z0-9_.-]+)+$/;
/** An HTTP path (and optional query) on the workload's port. */
export const NODE_HEALTH_PATH_PATTERN =
	/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]{0,255}$/;

/** Name the sidecars reach the main container by (`http://workload:<port>`). */
export const NODE_WORKLOAD_HOSTNAME = "workload";
export const NODE_MAX_SIDECARS = 2;
export const NODE_SIDECAR_MAX_ARGS = 16;
export const NODE_SIDECAR_MAX_ARG_CHARS = 512;

/** A helper container next to the workload (Ryu: the tunnel connector). */
export const NodeSidecarSchema = z
	.object({
		args: z
			.array(z.string().max(NODE_SIDECAR_MAX_ARG_CHARS))
			.max(NODE_SIDECAR_MAX_ARGS)
			.default([]),
		env: NodeEnvSchema.default({}),
		image: NodeImageSchema,
		name: z
			.string()
			.regex(/^[a-z][a-z0-9-]{0,30}$/)
			.refine((name) => name !== NODE_WORKLOAD_HOSTNAME, {
				message: `"${NODE_WORKLOAD_HOSTNAME}" is the main container's name`,
			}),
	})
	.strict();
export type NodeSidecar = z.infer<typeof NodeSidecarSchema>;

/**
 * The container a Ryu node runs: pulled by digest, one container with
 * restart always under the node's container egress policy, its env
 * secret (sealed at rest, sent only to the node's agent, never answered),
 * `dataPath` backed by a Docker volume on the node's disk (survives stop,
 * start, reboot and an image change). `port` is published on the node
 * only when it is also in the request's `ports`.
 */
export const NodeWorkloadSchema = z
	.object({
		dataPath: z
			.string()
			.max(255)
			.regex(NODE_DATA_PATH_PATTERN)
			.refine((path) => !path.split("/").includes(".."), {
				message: "must not contain ..",
			}),
		env: NodeEnvSchema.default({}),
		healthPath: z.string().regex(NODE_HEALTH_PATH_PATTERN),
		image: NodeImageSchema,
		port: z.number().int().min(1).max(65_535),
		sidecars: z
			.array(NodeSidecarSchema)
			.max(NODE_MAX_SIDECARS)
			.default([])
			.refine(
				(sidecars) =>
					new Set(sidecars.map((sidecar) => sidecar.name)).size ===
					sidecars.length,
				{ message: "sidecar names must differ" }
			),
	})
	.strict();
export type NodeWorkload = z.infer<typeof NodeWorkloadSchema>;

/**
 * Per-node caps of the workload (all its containers together), each
 * bounded by the server's config (`NODE_LIMIT_MAX_*`); absent = the
 * config's maximum. `cpuPercent` is a share of the whole VM.
 */
export const NodeLimitsSchema = z
	.object({
		cpuPercent: z.number().int().min(1).max(100),
		egressGbPerMonth: z.number().int().min(1).max(100_000),
		egressMbps: z.number().int().min(1).max(10_000),
		memoryMb: z.number().int().min(64).max(1_048_576),
	})
	.strict();
export type NodeLimits = z.infer<typeof NodeLimitsSchema>;

/** Caller tags copied onto every cloud resource of the node. */
export const NODE_MAX_TAGS = 5;
export const NODE_TAG_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,62}$/;
export const NODE_TAG_VALUE_PATTERN = /^[A-Za-z0-9 _.:=+@-]{0,128}$/;
/** Tag names reserved for Alchemy's own tags (`alchemy-managed`, `alchemy-node-id`). */
export const NODE_RESERVED_TAG_PREFIX = "alchemy";
export const NodeTagsSchema = z
	.record(
		z
			.string()
			.regex(NODE_TAG_NAME_PATTERN)
			.refine((name) => !name.startsWith(NODE_RESERVED_TAG_PREFIX), {
				message: `names starting with "${NODE_RESERVED_TAG_PREFIX}" are reserved`,
			}),
		z.string().regex(NODE_TAG_VALUE_PATTERN)
	)
	.refine((tags) => Object.keys(tags).length <= NODE_MAX_TAGS, {
		message: `at most ${NODE_MAX_TAGS} tags`,
	});
export type NodeTags = z.infer<typeof NodeTagsSchema>;

/** Body of `POST /internal/nodes/v1/nodes`. */
export const NodeRequestSchema = z
	.object({
		accountId: NodeAccountIdSchema,
		/**
		 * Ask for the node's HTTPS name (`https://<id>.<NODE_HTTPS_DOMAIN>`,
		 * ./node-https.ts): a DNS record and an HTTPS front on port 443 of
		 * the node. Off unless asked for; needs a workload, and an operator
		 * who configured HTTPS names (422 `node_not_allowed` otherwise).
		 */
		https: z.boolean().default(false),
		/** Only Ryu nodes are requested through the API; game servers have their own routes. */
		kind: z.literal("ryu_node"),
		limits: NodeLimitsSchema.partial().optional(),
		/** With a workload: only its port (either protocol), published to the gateway. */
		ports: z.array(NodePortSchema).max(NODE_MAX_PORTS).default([]),
		/** Provider to create the node on; absent = the default configured one. */
		provider: NodeProviderSchema.optional(),
		/** Region from the provider's allow-list; absent = its default region. */
		region: z.string().regex(NODE_REGION_PATTERN).optional(),
		/** Size in the provider's terms; absent = its default. */
		size: z.string().regex(NODE_SIZE_PATTERN).optional(),
		tags: NodeTagsSchema.optional(),
		workload: NodeWorkloadSchema.optional(),
	})
	.superRefine((body, ctx) => {
		const { workload } = body;
		if (workload && body.ports.some((port) => port.port !== workload.port)) {
			ctx.addIssue({
				code: "custom",
				message: "with a workload, ports may only name workload.port",
				path: ["ports"],
			});
		}
		if (body.https && !workload) {
			ctx.addIssue({
				code: "custom",
				message: "an HTTPS name serves a workload: https needs workload",
				path: ["https"],
			});
		}
	});
export type NodeRequest = z.infer<typeof NodeRequestSchema>;

/** Body of `PATCH /internal/nodes/v1/nodes/{id}`: a new image digest, same data. */
export const NodePatchSchema = z
	.object({ workload: z.object({ image: NodeImageSchema }).strict() })
	.strict();
export type NodePatch = z.infer<typeof NodePatchSchema>;

/** Query of `GET /internal/nodes/v1/nodes`. */
export const NodeListQuerySchema = z.object({
	accountId: NodeAccountIdSchema,
});

/** What the workload is doing, as its agent last reported. */
export const NODE_WORKLOAD_STATES = [
	"pending",
	"pulling",
	"running",
	"unhealthy",
	"exited",
] as const;
export const NodeWorkloadStateSchema = z.enum(NODE_WORKLOAD_STATES);
export type NodeWorkloadState = z.infer<typeof NodeWorkloadStateSchema>;

/** Machine-readable reason of a failed node (`errorCode`, next to `error`). */
export const NODE_ERROR_CODES = [
	"quota_exceeded",
	"capacity_unavailable",
	"image_pull_failed",
	"workload_unhealthy",
	"agent_never_connected",
	"https_unavailable",
	"guard_stopped",
	"resource_gone",
	"internal",
] as const;
export const NodeErrorCodeSchema = z.enum(NODE_ERROR_CODES);
export type NodeErrorCode = z.infer<typeof NodeErrorCodeSchema>;

/** Which cap cut the workload off (null: none). */
export const NodeLimitHitSchema = z.enum(["egress"]).nullable();
export type NodeLimitHit = z.infer<typeof NodeLimitHitSchema>;

export const NodeUsageSchema = z.object({
	cpuSecondsLast24h: z.number().nonnegative(),
	egressBytesThisMonth: z.number().int().nonnegative(),
});
export type NodeUsage = z.infer<typeof NodeUsageSchema>;

/** A node as the internal API returns it (never the workload env). */
export const NodeViewSchema = z.object({
	accountId: z.string(),
	/** When the node's agent first opened its tunnel since the last (re)start; null until then. */
	agentConnectedAt: z.string().nullable(),
	/** Last message from the agent (heartbeat answers included); null until it connected. */
	agentLastSeenAt: z.string().nullable(),
	createdAt: z.string(),
	error: z.string().nullable(),
	errorCode: NodeErrorCodeSchema.nullable(),
	id: z.string(),
	ipv4: z.string().nullable(),
	kind: NodeKindSchema,
	limitHit: NodeLimitHitSchema,
	/** Effective caps; null without a workload. */
	limits: NodeLimitsSchema.nullable(),
	ports: z.array(NodePortSchema),
	provider: NodeProviderSchema,
	/** `https://<id>.<NODE_HTTPS_DOMAIN>`: where the workload is served; null unless the request asked for an HTTPS name (`https: true`). */
	publicUrl: z.string().nullable(),
	/** When the node's agent first saw a TLS handshake succeed on that name since the VM came up. */
	publicUrlReadyAt: z.string().nullable(),
	readyAt: z.string().nullable(),
	region: z.string(),
	releasedAt: z.string().nullable(),
	size: z.string(),
	status: NodeStatusSchema,
	tags: z.record(z.string(), z.string()),
	usage: NodeUsageSchema.nullable(),
	workload: z
		.object({
			healthyAt: z.string().nullable(),
			image: z.string(),
			restarts: z.number().int().nonnegative(),
			state: NodeWorkloadStateSchema,
		})
		.nullable(),
});
export type NodeView = z.infer<typeof NodeViewSchema>;

/** `error.code` values of the internal node API (besides the shared ones). */
export const NODE_API_ERRORS = {
	/** The account already has `NODE_API_MAX_PER_ACCOUNT` live nodes. */
	capReached: "node_cap_reached",
	/**
	 * The provider's cost guard stopped its resource group, or its state
	 * could not be read (503): nothing is created or started.
	 */
	guardStopped: "guard_stopped",
	/** The same idempotency key came with a different body. */
	idempotencyConflict: "idempotency_conflict",
	/** A size, region or limit outside the config's allow-list, a provider that is not configured, or an HTTPS name where none are. */
	notAllowed: "node_not_allowed",
	/** The service already has `NODE_API_MAX_LIVE` live nodes, or the provider its own cap (`AZURE_MAX_NODES`). */
	serviceCapReached: "service_cap_reached",
	/** The action does not fit the node's status (start while stopping, PATCH without a workload). */
	stateConflict: "node_state_conflict",
} as const;

/*
 * Node agent tunnel. A Ryu node's agent (`AGENT_ROLE=node`) dials the agent
 * tunnel like a game agent and speaks this small protocol instead of the
 * game one: it says hello, gets its workload (again after every connect and
 * every PATCH), and reports the workload's state and usage. The control
 * plane pings; every frame from the agent counts as a heartbeat.
 */

/** Docker network of a node's workload and sidecars (inter-container traffic on). */
export const NODE_WORKLOAD_NETWORK = "alchemy-node";
/** Its bridge interface: the egress policy and the egress caps key on it. */
export const NODE_WORKLOAD_BRIDGE = "alchemynode0";
export const NODE_WORKLOAD_SUBNET = "172.29.0.0/24";
/** Docker volume behind `dataPath` (on the node's OS disk). */
export const NODE_WORKLOAD_VOLUME = "alchemy-workload-data";
/** How often the agent reports while nothing changes. */
export const NODE_STATUS_INTERVAL_MS = 30_000;

/** The workload as the agent runs it: the request's fields plus the effective caps. */
export const NodeAgentWorkloadSchema = z.object({
	dataPath: z.string(),
	env: z.record(z.string(), z.string()),
	/** Bumped on every change (PATCH); the agent's reports name the one they are about. */
	generation: z.number().int().nonnegative(),
	healthPath: z.string(),
	/** The node's HTTPS front; null (or absent, from an older control plane): none. */
	https: NodeAgentHttpsSchema.nullable().default(null),
	image: NodeImageSchema,
	limits: NodeLimitsSchema,
	port: z.number().int().min(1).max(65_535),
	/** Protocols the port is published on (empty: reachable from the sidecars only). */
	publish: z.array(z.enum(["tcp", "udp"])),
	sidecars: z.array(
		z.object({
			args: z.array(z.string()),
			env: z.record(z.string(), z.string()),
			image: NodeImageSchema,
			name: z.string(),
		})
	),
});
export type NodeAgentWorkload = z.infer<typeof NodeAgentWorkloadSchema>;

export const ControlToNodeAgentSchema = z.discriminatedUnion("type", [
	z.object({ ts: z.number(), type: z.literal("ping") }),
	z.object({
		type: z.literal("node.workload"),
		workload: NodeAgentWorkloadSchema.nullable(),
	}),
]);
export type ControlToNodeAgent = z.infer<typeof ControlToNodeAgentSchema>;

/** A workload failure the agent reports (only codes the agent can know). */
export const NodeAgentFailureSchema = z.object({
	code: z.literal("image_pull_failed"),
	/** Short, with every env value scrubbed; shown as the node's `error`. */
	message: z.string().max(500),
});

export const NodeAgentStatusSchema = z.object({
	failure: NodeAgentFailureSchema.nullable(),
	generation: z.number().int().nonnegative(),
	/** Epoch ms of the first passing health check of this generation. */
	healthyAt: z.number().nullable(),
	/** Epoch ms of the first TLS handshake the agent completed on the HTTPS name (null: not yet, or no front). */
	httpsReadyAt: z.number().nullable().default(null),
	limitHit: NodeLimitHitSchema,
	restarts: z.number().int().nonnegative(),
	state: NodeWorkloadStateSchema,
	type: z.literal("node.status"),
	usage: NodeUsageSchema,
});
export type NodeAgentStatus = z.infer<typeof NodeAgentStatusSchema>;

export const NodeAgentToControlSchema = z.discriminatedUnion("type", [
	z.object({ ts: z.number(), type: z.literal("pong") }),
	z.object({
		agentVersion: z.string().max(64),
		type: z.literal("node.hello"),
	}),
	NodeAgentStatusSchema,
]);
export type NodeAgentToControl = z.infer<typeof NodeAgentToControlSchema>;
