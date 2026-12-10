import { isObjectIdString, newObjectId, toObjectId } from "@alchemy/db/ids";
import { Node, type NodeLean } from "@alchemy/db/models/node.model";
import {
	NODE_API_ERRORS,
	type NodePatch,
	type NodeRequest,
	type NodeStatus,
} from "@alchemy/shared/nodes";

import type { NodeHttpsConfig } from "../config-node-https";
import type { NodeApiConfig } from "../config-nodes";
import { conflict, notFound, serviceUnavailable } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { isDuplicateKeyError } from "../lib/mongo-errors";
import { assertStartsAllowed, type StartsSwitch } from "../lib/starts-paused";
import type { NodeAgentHub } from "./node-agent-hub";
import { admitUnderCaps } from "./node-caps";
import { ERROR_MAX_CHARS } from "./node-errors";
import { hostnameForRequest, type NodeDns } from "./node-https";
import { NodeOperations } from "./node-operations";
import type { NodeProviders, NodeProvisioner } from "./node-provider";
import { requestHash } from "./node-view";
import { effectiveLimits, type WorkloadSealer } from "./node-workload";
import { type ProviderRefusal, providerRefusalOf } from "./provider-refusal";

const log = createLogger("nodes");

/** How often the deadline and stale-operation sweep runs. */
export const SWEEP_INTERVAL_MS = 60_000;

export interface NodeServiceOptions extends StartsSwitch {
	/** The node agents connected to this process (workload pushes, disconnects). */
	agents: NodeAgentHub;
	api: NodeApiConfig;
	/** Where node names are kept; null: the control plane touches no DNS. */
	dns: NodeDns | null;
	/** Waits between the tries of a DNS write (tests shorten them). */
	dnsRetryDelaysMs?: readonly number[];
	/** HTTPS names of nodes (`NODE_HTTPS_*`); null: none. */
	https: NodeHttpsConfig | null;
	/** The configured clouds (./node-provider.ts); the service knows no other. */
	providers: NodeProviders;
	sealer: WorkloadSealer;
}

const stateConflict = (message: string) =>
	conflict(message, NODE_API_ERRORS.stateConflict);

/** 503 `guard_stopped`: the provider's cost guard takes no create or start. */
const guardStopped = (refusal: ProviderRefusal) =>
	serviceUnavailable(refusal.message, NODE_API_ERRORS.guardStopped);

/**
 * The provider's early answer for a caller's create or start
 * (`NodeProvisioner.admit`); the refusal itself when there is one. The
 * provider checks again inside its own create and start.
 */
async function refusalOf(
	provider: NodeProvisioner,
	action: "create" | "start"
): Promise<ProviderRefusal | null> {
	try {
		await provider.admit?.(action);
		return null;
	} catch (error) {
		const refusal = providerRefusalOf(error);
		if (!refusal) {
			throw error;
		}
		return refusal;
	}
}

/**
 * Ryu nodes on the configured providers, for the internal node API: an
 * idempotent request (one node per service and idempotency key, refused
 * past the service, provider and account caps, while starts are paused
 * and while the provider's cost guard is stopped), reads,
 * stop and start, an image change, and an idempotent release. The cloud
 * steps run in the background ({@link NodeOperations}); `resume` picks up
 * what a stopped process left and `startSweeper` runs the periodic sweep.
 */
export class NodeService {
	private readonly options: NodeServiceOptions;
	readonly operations: NodeOperations;
	private sweeper: ReturnType<typeof setInterval> | null = null;

	constructor(options: NodeServiceOptions) {
		this.options = options;
		this.operations = new NodeOperations({
			disconnect: (id) => options.agents.disconnect(id),
			dns: options.dns,
			dnsRetryDelaysMs: options.dnsRetryDelaysMs,
			https: options.https,
			providers: options.providers,
			startsPaused: options.startsPaused,
			workloadDeadlineMs: options.api.workloadDeadlineMs,
		});
	}

	/** The node agents connected to this process (the agent tunnel serves them). */
	get agents(): NodeAgentHub {
		return this.options.agents;
	}

	/** Resolves when every background step started so far has ended (tests, shutdown). */
	settle(): Promise<void> {
		return this.operations.settle();
	}

	/** Picks up what a stopped process left (see {@link NodeOperations.resume}). */
	resume(now = new Date()): Promise<number> {
		return this.operations.resume(now);
	}

	/** One sweep now (see {@link NodeOperations.sweep}). */
	sweep(now = new Date()): Promise<number> {
		return this.operations.sweep(now);
	}

	/** Start the periodic sweep (deadlines, stale steps). */
	startSweeper(intervalMs = SWEEP_INTERVAL_MS): void {
		this.sweeper ??= setInterval(() => {
			this.sweep().catch(() => undefined);
		}, intervalMs);
	}

	stopSweeper(): void {
		if (this.sweeper) {
			clearInterval(this.sweeper);
			this.sweeper = null;
		}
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
		const { api, https, providers, sealer } = this.options;
		const provider = providers.forRequest(body.provider);
		const { region, size } = provider.placement(body.size, body.region);
		const limits = body.workload
			? effectiveLimits(api.limitMax, body.limits)
			: null;
		const _id = newObjectId();
		const hostname = hostnameForRequest(https, _id.toString(), body);
		const refusal = await refusalOf(provider, "create");
		if (refusal) {
			throw guardStopped(refusal);
		}
		let node: NodeLean;
		try {
			const created = await admitUnderCaps(
				api,
				{ accountId: body.accountId, provider, service },
				() =>
					Node.create({
						_id,
						accountId: body.accountId,
						hostname,
						idempotencyKey,
						kind: body.kind,
						limits,
						ports: body.ports,
						provider: provider.name,
						region,
						requestHash: hash,
						service,
						size,
						status: "requested",
						tags: body.tags ?? {},
						workload: body.workload ? sealer.stored(body.workload) : null,
					})
			);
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
		this.operations.background(id, () => this.operations.provision(id));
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

	/** Move a node on from the status it was read in; null when it moved meanwhile. */
	private claim(
		node: NodeLean,
		set: Record<string, unknown>
	): Promise<NodeLean | null> {
		return Node.findOneAndUpdate(
			{ _id: node._id, status: node.status },
			{ $set: set },
			{ returnDocument: "after" }
		)
			.lean<NodeLean>()
			.exec();
	}

	/**
	 * Release a node: its cloud resources are deleted in the background
	 * (status `releasing`, then `released`) and its workload env is dropped
	 * now. A node in the middle of a create, stop or start is deleted as
	 * soon as that step ends. Releasing again is a no-op. Works while
	 * starts are paused.
	 */
	async release(service: string, id: string): Promise<NodeLean> {
		const node = await this.get(service, id);
		if (node.status === "released" || node.status === "releasing") {
			return node;
		}
		const after = await this.claim(node, {
			status: "releasing",
			...(node.workload ? { "workload.sealedEnv": null } : {}),
		});
		if (!after) {
			return await this.release(service, id);
		}
		log.info("node release requested", { id, service });
		const busy: readonly NodeStatus[] = [
			"provisioning",
			"stopping",
			"starting",
		];
		if (!busy.includes(node.status)) {
			this.operations.background(id, () => this.operations.teardown(id));
		}
		return after;
	}

	/**
	 * Stop a node: its VM is deallocated (no compute billed), its disk and
	 * data stay; `stopping`, then `stopped`. Idempotent; a stop that failed
	 * runs again. Works while starts are paused. 409 `node_state_conflict`
	 * while the node is being created, started or released.
	 */
	async stop(service: string, id: string): Promise<NodeLean> {
		const node = await this.get(service, id);
		if (node.status === "stopped") {
			return node;
		}
		if (node.status === "stopping") {
			if (node.error) {
				this.operations.background(id, () => this.operations.deallocate(id));
			}
			return node;
		}
		const stoppable =
			node.status === "running" ||
			(node.status === "failed" && node.readyAt !== null);
		if (!stoppable) {
			throw stateConflict(`A ${node.status} node cannot be stopped`);
		}
		const after = await this.claim(node, { status: "stopping" });
		if (!after) {
			return await this.stop(service, id);
		}
		log.info("node stop requested", { id, service });
		this.operations.background(id, () => this.operations.deallocate(id));
		return after;
	}

	/**
	 * Start a stopped node with a fresh agent token, the same workload and
	 * the same data; `starting`, then `running`. Idempotent (a starting or
	 * running node answers as it is). 503 `starts_paused` while starts are
	 * paused; 503 `guard_stopped` while the provider's cost guard is stopped
	 * (the reason is kept on the node, which stays stopped); 409
	 * `node_state_conflict` from any other status.
	 */
	async start(service: string, id: string): Promise<NodeLean> {
		const node = await this.get(service, id);
		if (node.status === "starting" || node.status === "running") {
			return node;
		}
		if (node.status !== "stopped") {
			throw stateConflict(`A ${node.status} node cannot be started`);
		}
		assertStartsAllowed(this.options);
		const refusal = await refusalOf(
			this.options.providers.of(node.provider),
			"start"
		);
		if (refusal) {
			await this.claim(node, {
				error: refusal.message.slice(0, ERROR_MAX_CHARS),
				errorCode: refusal.code,
			});
			throw guardStopped(refusal);
		}
		const after = await this.claim(node, {
			error: null,
			errorCode: null,
			status: "starting",
		});
		if (!after) {
			return await this.start(service, id);
		}
		log.info("node start requested", { id, service });
		this.operations.background(id, () => this.operations.boot(id));
		return after;
	}

	/**
	 * Move the workload to a new image digest; the data volume stays. The
	 * same image again is a no-op. A running (or workload-failed) node's
	 * agent gets it now; a stopped one runs it at its next start. 503
	 * `starts_paused` while starts are paused (the change restarts the
	 * workload); 409 `node_state_conflict` without a workload or once
	 * released.
	 */
	async patch(
		service: string,
		id: string,
		patch: NodePatch
	): Promise<NodeLean> {
		const node = await this.get(service, id);
		const { workload } = node;
		if (!workload) {
			throw stateConflict("This node has no workload");
		}
		if (node.status === "releasing" || node.status === "released") {
			throw stateConflict(`A ${node.status} node cannot change its image`);
		}
		if (workload.image === patch.workload.image) {
			return node;
		}
		assertStartsAllowed(this.options);
		const vmUp = node.status === "running" || node.status === "failed";
		const after = await Node.findOneAndUpdate(
			{
				_id: node._id,
				status: node.status,
				"workload.generation": workload.generation,
			},
			{
				$set: {
					"workload.generation": workload.generation + 1,
					"workload.healthyAt": null,
					"workload.image": patch.workload.image,
					"workload.restarts": 0,
					"workload.since": vmUp ? new Date() : null,
					"workload.state": "pending",
				},
			},
			{ returnDocument: "after" }
		)
			.lean<NodeLean>()
			.exec();
		if (!after) {
			return await this.patch(service, id, patch);
		}
		log.info("node image changed", {
			generation: workload.generation + 1,
			id,
			service,
		});
		await this.options.agents.push(id);
		return after;
	}
}
