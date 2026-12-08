import { createHash } from "node:crypto";

import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { Node, type NodeLean } from "@alchemy/db/models/node.model";
import {
	azureAgentEnv,
	azureNodeCustomData,
} from "@alchemy/infra/azure-node-boot";
import { splitList } from "@alchemy/infra/boot-shell";
import {
	NODE_API_ERRORS,
	NODE_LIVE_STATUSES,
	type NodeRequest,
	type NodeStatus,
	type NodeView,
} from "@alchemy/shared/nodes";

import type { AzureConfig, NodeApiConfig } from "../config-azure";
import { ApiHttpError, conflict, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { isDuplicateKeyError } from "../lib/mongo-errors";
import { assertStartsAllowed, type StartsSwitch } from "../lib/starts-paused";
import { generateAgentToken, hashToken } from "../lib/tokens";
import type { AzureVms } from "./azure-vm";
import type { NodeSpec } from "./node-spec";

const log = createLogger("nodes");

/** A node left mid-operation this long ago was dropped by a stopped API. */
export const STALE_OPERATION_MS = 30 * 60_000;
/** Longest `error` kept on a node. */
const ERROR_MAX_CHARS = 500;

export interface NodeServiceOptions extends StartsSwitch {
	api: NodeApiConfig;
	azure: AzureConfig;
	/** The agents' control plane URL (`PUBLIC_API_URL`). */
	controlPlaneUrl: string;
	/** Operator break-glass keys (GS_SSH_KEYS). */
	sshKeys: string | null;
	vms: AzureVms;
}

/** Canonical JSON (sorted keys) of a request body, hashed. */
export function requestHash(body: NodeRequest): string {
	const canonical = (value: unknown): unknown => {
		if (Array.isArray(value)) {
			return value.map(canonical);
		}
		if (value && typeof value === "object") {
			return Object.fromEntries(
				Object.entries(value as Record<string, unknown>)
					.filter(([, entry]) => entry !== undefined)
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([key, entry]) => [key, canonical(entry)])
			);
		}
		return value;
	};
	return createHash("sha256")
		.update(JSON.stringify(canonical(body)))
		.digest("hex");
}

/** A node as the internal API answers it. */
export function nodeView(node: NodeLean): NodeView {
	return {
		accountId: node.accountId,
		agentConnectedAt: node.agentConnectedAt?.toISOString() ?? null,
		createdAt: node.createdAt.toISOString(),
		error: node.error,
		id: node._id.toString(),
		ipv4: node.ipv4,
		kind: node.kind,
		ports: node.ports.map((port) => ({
			port: port.port,
			protocol: port.protocol,
		})),
		provider: node.provider,
		readyAt: node.readyAt?.toISOString() ?? null,
		region: node.region,
		releasedAt: node.releasedAt?.toISOString() ?? null,
		size: node.size,
		status: node.status,
	};
}

/** A Ryu node's spec: its ports, open to the configured gateway sources only. */
const specOf = (node: NodeLean, azure: AzureConfig): NodeSpec => ({
	id: node._id.toString(),
	kind: node.kind,
	ports: node.ports,
	size: node.size,
	sources: azure.nodeInboundSources,
});

/**
 * Ryu nodes on Azure, for the internal node API: an idempotent request
 * (one node per service and idempotency key, refused past the account's
 * cap and while starts are paused), reads, and an idempotent release.
 * Creating and deleting the cloud resources runs in the background of
 * the API process; `resume` picks up what a stopped process left.
 */
export class NodeService {
	private readonly options: NodeServiceOptions;
	private readonly running = new Set<Promise<void>>();

	constructor(options: NodeServiceOptions) {
		this.options = options;
	}

	/** Resolves when every background operation started so far has ended (tests, shutdown). */
	async settle(): Promise<void> {
		while (this.running.size > 0) {
			await Promise.allSettled([...this.running]);
		}
	}

	private background(work: () => Promise<void>): void {
		const task = work().catch((error: unknown) =>
			log.error("node operation failed", { error: errorMessage(error) })
		);
		this.running.add(task);
		task.finally(() => this.running.delete(task));
	}

	/**
	 * Request a node. A key seen before answers its node (`created: false`)
	 * when the body is the same and 409 `idempotency_conflict` otherwise.
	 */
	async request(
		service: string,
		idempotencyKey: string,
		body: NodeRequest
	): Promise<{ created: boolean; node: NodeLean }> {
		const hash = requestHash(body);
		const replay = await this.replay(service, idempotencyKey, hash);
		if (replay) {
			return { created: false, node: replay };
		}
		assertStartsAllowed(this.options);
		const { api, azure } = this.options;
		const size = body.size ?? azure.vmSize;
		if (!azure.sizes.includes(size)) {
			throw new ApiHttpError(
				422,
				NODE_API_ERRORS.notAllowed,
				`Size ${size} is not allowed (allowed: ${azure.sizes.join(", ")})`
			);
		}
		const live = await Node.countDocuments({
			accountId: body.accountId,
			service,
			status: { $in: NODE_LIVE_STATUSES },
		}).exec();
		if (live >= api.maxPerAccount) {
			throw conflict(
				`Account ${body.accountId} already has ${live} nodes (limit ${api.maxPerAccount}); release one first`,
				NODE_API_ERRORS.capReached
			);
		}
		let node: NodeLean;
		try {
			const created = await Node.create({
				accountId: body.accountId,
				idempotencyKey,
				kind: body.kind,
				ports: body.ports,
				provider: "azure",
				region: azure.location,
				requestHash: hash,
				service,
				size,
				status: "requested",
			});
			node = created.toObject() as NodeLean;
		} catch (error) {
			// Two requests with one key at once: the other one created it.
			const raced = isDuplicateKeyError(error)
				? await this.replay(service, idempotencyKey, hash)
				: null;
			if (!raced) {
				throw error;
			}
			return { created: false, node: raced };
		}
		const id = node._id.toString();
		log.info("node requested", { accountId: body.accountId, id, service });
		this.background(() => this.provision(id));
		return { created: true, node };
	}

	private async replay(
		service: string,
		idempotencyKey: string,
		hash: string
	): Promise<NodeLean | null> {
		const existing = await Node.findOne({ idempotencyKey, service })
			.lean<NodeLean>()
			.exec();
		if (existing && existing.requestHash !== hash) {
			throw conflict(
				"This idempotency key was used with a different request",
				NODE_API_ERRORS.idempotencyConflict
			);
		}
		return existing;
	}

	/** One node of the service; 404 for anything else. */
	async get(service: string, id: string): Promise<NodeLean> {
		const node = isObjectIdString(id)
			? await Node.findOne({ _id: toObjectId(id), service })
					.lean<NodeLean>()
					.exec()
			: null;
		if (!node) {
			throw notFound("Node not found");
		}
		return node;
	}

	/** The account's nodes of the service, newest first. */
	list(service: string, accountId: string): Promise<NodeLean[]> {
		return Node.find({ accountId, service })
			.sort({ createdAt: -1 })
			.limit(100)
			.lean<NodeLean[]>()
			.exec();
	}

	/**
	 * Release a node: its cloud resources are deleted in the background
	 * (status `releasing`, then `released`). A node being created is
	 * deleted as soon as its creation ends. Releasing again is a no-op.
	 */
	async release(service: string, id: string): Promise<NodeLean> {
		const node = await this.get(service, id);
		if (node.status === "released" || node.status === "releasing") {
			return node;
		}
		const before = await Node.findOneAndUpdate(
			{ _id: node._id, status: node.status },
			{ $set: { status: "releasing" } }
		)
			.lean<NodeLean>()
			.exec();
		if (!before) {
			// It moved on meanwhile (its creation ended): try again from there.
			return await this.release(service, id);
		}
		log.info("node release requested", { id, service });
		if (before.status !== "provisioning") {
			this.background(() => this.teardown(id));
		}
		return { ...before, status: "releasing" };
	}

	private async setStatus(
		id: string,
		from: NodeStatus,
		set: Record<string, unknown>
	): Promise<boolean> {
		const result = await Node.updateOne(
			{ _id: toObjectId(id), status: from },
			{ $set: set }
		).exec();
		return result.modifiedCount === 1;
	}

	/** Create the node's VM; claimed atomically, so one process does it. */
	async provision(id: string, from: NodeStatus = "requested"): Promise<void> {
		if (this.options.startsPaused) {
			log.info("starts paused: node left requested", { id });
			return;
		}
		const token = generateAgentToken();
		const claimed = await Node.findOneAndUpdate(
			{ _id: toObjectId(id), status: from },
			{
				$set: {
					agentTokenHash: hashToken(token),
					error: null,
					status: "provisioning",
				},
			},
			{ returnDocument: "after" }
		)
			.lean<NodeLean>()
			.exec();
		if (!claimed) {
			return;
		}
		const spec = specOf(claimed, this.options.azure);
		const { azure, controlPlaneUrl, sshKeys, vms } = this.options;
		const started = Date.now();
		try {
			await vms.create(spec, {
				customData: azureNodeCustomData({
					agentBundleSha256: azure.agentBundleSha256,
					agentBundleUrl: azure.agentBundleUrl,
					authorizedKeys: splitList(sshKeys ?? undefined),
				}),
				userData: azureAgentEnv({ controlPlaneUrl, nodeId: id, token }),
			});
			const ipv4 = await vms.publicIpv4(spec);
			const ready = await this.setStatus(id, "provisioning", {
				ipv4,
				readyAt: new Date(),
				status: "running",
			});
			log.info("node running", {
				id,
				ipv4,
				seconds: (Date.now() - started) / 1000,
			});
			if (!ready) {
				// Released while it was being created.
				await this.teardown(id);
			}
		} catch (error) {
			const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
			log.error("node provisioning failed", { error: message, id });
			const failed = await this.setStatus(id, "provisioning", {
				error: message,
				status: "failed",
			});
			if (!failed) {
				await this.teardown(id);
			}
		}
	}

	/** Delete the node's cloud resources and mark it released. */
	async teardown(id: string): Promise<void> {
		const node = await Node.findById(id).lean<NodeLean>().exec();
		if (node?.status !== "releasing") {
			return;
		}
		try {
			await this.options.vms.delete(specOf(node, this.options.azure));
		} catch (error) {
			const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
			log.error("node release failed; retried at the next boot", {
				error: message,
				id,
			});
			await this.setStatus(id, "releasing", { error: message });
			return;
		}
		await this.setStatus(id, "releasing", {
			agentTokenHash: null,
			ipv4: null,
			releasedAt: new Date(),
			status: "released",
		});
		log.info("node released", { id });
	}

	/**
	 * At boot: create the nodes still `requested` (not while starts are
	 * paused), create again the ones a stopped process left `provisioning`
	 * (every ARM call is idempotent) and delete the ones left `releasing`.
	 * Returns how many nodes it picked up.
	 */
	async resume(now = new Date()): Promise<number> {
		const stale = new Date(now.getTime() - STALE_OPERATION_MS);
		const nodes = await Node.find({
			$or: [
				{ status: "requested" },
				{ status: "releasing" },
				{ status: "provisioning", updatedAt: { $lt: stale } },
			],
		})
			.select({ _id: 1, status: 1 })
			.lean<Pick<NodeLean, "_id" | "status">[]>()
			.exec();
		for (const node of nodes) {
			const id = node._id.toString();
			if (node.status === "releasing") {
				this.background(() => this.teardown(id));
			} else {
				this.background(() => this.provision(id, node.status));
			}
		}
		return nodes.length;
	}
}
