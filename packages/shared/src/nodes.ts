import { z } from "zod";

/**
 * General compute nodes (CEO decision, 8 Dec 2026: Ryu provisions its nodes
 * through Alchemy). A node is one VM that runs the Alchemy agent; its
 * `kind` says what it is for. Game servers stay `GameServer` documents and
 * become nodes only inside the provisioner (the game-only fields are mapped
 * to a node spec there); Ryu nodes are `Node` documents requested through
 * the internal node API (`/internal/nodes/v1`, see the self-hosting docs).
 */

/** What a node runs. */
export const NODE_KINDS = ["game_server", "ryu_node"] as const;
export const NodeKindSchema = z.enum(NODE_KINDS);
export type NodeKind = z.infer<typeof NodeKindSchema>;

/**
 * Lifecycle of a requested node: `requested` (stored, nothing created
 * yet), `provisioning` (cloud resources being created), `running` (VM up
 * with its public IP; `agentConnectedAt` is set once its agent dials
 * in), `failed` (provisioning gave up; `error` says why, release still
 * cleans up), `releasing` (deletion in progress), `released`
 * (every cloud resource deleted; the record is kept for the idempotency
 * key and the audit trail).
 */
export const NODE_STATUSES = [
	"requested",
	"provisioning",
	"running",
	"failed",
	"releasing",
	"released",
] as const;
export const NodeStatusSchema = z.enum(NODE_STATUSES);
export type NodeStatus = z.infer<typeof NodeStatusSchema>;

/** Statuses that count against an account's node cap. */
export const NODE_LIVE_STATUSES: readonly NodeStatus[] = [
	"requested",
	"provisioning",
	"running",
	"failed",
	"releasing",
];

/**
 * Cloud providers a node can live on; each is one implementation of the
 * server's node provider interface (apps/server/src/nodes/node-provider.ts).
 */
export const NODE_PROVIDERS = ["azure"] as const;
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

/** Body of `POST /internal/nodes/v1/nodes`. */
export const NodeRequestSchema = z.object({
	accountId: NodeAccountIdSchema,
	/** Only Ryu nodes are requested through the API; game servers have their own routes. */
	kind: z.literal("ryu_node"),
	ports: z.array(NodePortSchema).max(NODE_MAX_PORTS).default([]),
	/** Provider to create the node on; absent = the default configured one. */
	provider: NodeProviderSchema.optional(),
	/**
	 * Size in the provider's terms; absent = its default. Azure: one of
	 * `AZURE_VM_SIZES` (default `AZURE_VM_SIZE`), region `AZURE_LOCATION`.
	 */
	size: z.string().regex(NODE_SIZE_PATTERN).optional(),
});
export type NodeRequest = z.infer<typeof NodeRequestSchema>;

/** Query of `GET /internal/nodes/v1/nodes`. */
export const NodeListQuerySchema = z.object({
	accountId: NodeAccountIdSchema,
});

/** A node as the internal API returns it. */
export const NodeViewSchema = z.object({
	accountId: z.string(),
	/** When the node's agent last opened its tunnel; null until it has connected. */
	agentConnectedAt: z.string().nullable(),
	createdAt: z.string(),
	error: z.string().nullable(),
	id: z.string(),
	ipv4: z.string().nullable(),
	kind: NodeKindSchema,
	ports: z.array(NodePortSchema),
	provider: NodeProviderSchema,
	readyAt: z.string().nullable(),
	region: z.string(),
	releasedAt: z.string().nullable(),
	size: z.string(),
	status: NodeStatusSchema,
});
export type NodeView = z.infer<typeof NodeViewSchema>;

/** `error.code` values of the internal node API (besides the shared ones). */
export const NODE_API_ERRORS = {
	/** The account already has `NODE_API_MAX_PER_ACCOUNT` live nodes. */
	capReached: "node_cap_reached",
	/** The same idempotency key came with a different body. */
	idempotencyConflict: "idempotency_conflict",
	/** A size outside the provider's allow-list (Azure: `AZURE_VM_SIZES`) or a provider that is not configured. */
	notAllowed: "node_not_allowed",
} as const;
