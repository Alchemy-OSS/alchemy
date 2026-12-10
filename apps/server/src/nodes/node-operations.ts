import { toObjectId } from "@alchemy/db/ids";
import { Node, type NodeLean } from "@alchemy/db/models/node.model";
import type { NodeErrorCode, NodeStatus } from "@alchemy/shared/nodes";

import type { NodeHttpsConfig } from "../config-node-https";
import { createLogger, errorMessage } from "../lib/logger";
import type { StartsSwitch } from "../lib/starts-paused";
import { generateAgentToken, hashToken } from "../lib/tokens";
import {
	ERROR_MAX_CHARS,
	type NodeFailure,
	nodeFailureOf,
} from "./node-errors";
import type { NodeDns } from "./node-https";
import { NodeNameError, NodeNames } from "./node-names";
import type { NodeProviders } from "./node-provider";
import { providerNode } from "./node-view";

const log = createLogger("nodes");

/** A node left mid-operation this long ago was dropped by a stopped API. */
export const STALE_OPERATION_MS = 30 * 60_000;

/** Statuses of an operation in flight (picked up again once stale). */
const IN_FLIGHT: readonly NodeStatus[] = [
	"provisioning",
	"stopping",
	"starting",
	"releasing",
];

export interface NodeOperationsOptions extends StartsSwitch {
	/** Close the node's agent tunnel (its VM stopped or is going away). */
	disconnect: (id: string) => void;
	/** Where node names are kept; null: the control plane touches no DNS. */
	dns: NodeDns | null;
	/** Waits between the tries of a DNS write (tests shorten them). */
	dnsRetryDelaysMs?: readonly number[];
	/** HTTPS names of nodes (`NODE_HTTPS_*`); null: none. */
	https: NodeHttpsConfig | null;
	providers: NodeProviders;
	/** A workload not healthy this long after its VM is up fails the node. */
	workloadDeadlineMs: number;
}

/** `$set` of a node becoming `running` now: fresh agent and workload clocks. */
function runningSet(
	node: NodeLean,
	ipv4: string | null,
	now: Date
): Record<string, unknown> {
	return {
		agentConnectedAt: null,
		error: null,
		errorCode: null,
		ipv4,
		readyAt: node.readyAt ?? now,
		runningSince: now,
		status: "running",
		...(node.workload
			? {
					"workload.healthyAt": null,
					"workload.httpsReadyAt": null,
					"workload.since": now,
					"workload.state": "pending",
				}
			: {}),
	};
}

/**
 * The cloud side of the node lifecycle, run in the background of the API
 * process: create, stop (deallocate), start, delete, the boot pickup of
 * what a stopped process left, and the periodic sweep (stale operations,
 * the agent, workload and HTTPS name deadlines). Each step claims the node
 * with a status compare-and-set, so one process does it; a step that finds
 * the node released meanwhile deletes what it made. A named node's DNS
 * record follows its address ({@link NodeNames}): written once the VM has
 * one and before the node is reported running, removed before the address
 * is given back. A node whose record could not be written is never
 * reported running (`https_unavailable`: a create ends `failed`, a start
 * ends `stopped` with its VM deallocated again).
 */
export class NodeOperations {
	private readonly options: NodeOperationsOptions;
	private readonly running = new Set<Promise<void>>();
	/** Nodes with a step running in this process (the sweep leaves them alone). */
	private readonly busy = new Set<string>();
	private readonly names: NodeNames;

	constructor(options: NodeOperationsOptions) {
		this.options = options;
		this.names = new NodeNames(options.dns, options.dnsRetryDelaysMs);
	}

	/** The node as its provider sees it under the current HTTPS config. */
	private cloud(node: NodeLean) {
		return providerNode(node, this.options.https);
	}

	/** Resolves when every background step started so far has ended (tests, shutdown). */
	async settle(): Promise<void> {
		while (this.running.size > 0) {
			await Promise.allSettled([...this.running]);
		}
	}

	/** Run a step in the background, at most one per node in this process. */
	background(id: string, work: () => Promise<void>): void {
		if (this.busy.has(id)) {
			return;
		}
		this.busy.add(id);
		const task = work()
			.catch((error: unknown) =>
				log.error("node operation failed", { error: errorMessage(error), id })
			)
			.finally(() => {
				this.busy.delete(id);
				this.running.delete(task);
			});
		this.running.add(task);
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

	/**
	 * Create the node's VM; claimed atomically, so one process does it. A
	 * failure, a provider's refusal included (its cost guard is stopped, its
	 * resource group is gone), leaves the node `failed`: no sweep and no
	 * boot picks a failed node up again.
	 */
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
					errorCode: null,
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
		const started = Date.now();
		try {
			const { ipv4 } = await this.options.providers
				.of(claimed.provider)
				.create(this.cloud(claimed), { agentToken: token });
			await this.names.point(claimed, ipv4);
			const ready = await this.setStatus(
				id,
				"provisioning",
				runningSet(claimed, ipv4, new Date())
			);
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
			const failure = nodeFailureOf(error);
			log.error("node provisioning failed", {
				code: failure.code,
				error: failure.message,
				id,
			});
			const failed = await this.setStatus(id, "provisioning", {
				error: failure.message,
				errorCode: failure.code,
				status: "failed",
			});
			if (!failed) {
				await this.teardown(id);
			}
		}
	}

	/**
	 * Deallocate the node's VM (disk kept); `stopping` -> `stopped`.
	 * `reason`: why Alchemy itself stops it, kept on the stopped node.
	 */
	async deallocate(
		id: string,
		reason: NodeFailure | null = null
	): Promise<void> {
		const node = await Node.findById(id).lean<NodeLean>().exec();
		if (node?.status !== "stopping") {
			return;
		}
		let gone = reason;
		try {
			await this.options.providers.of(node.provider).stop(this.cloud(node));
		} catch (error) {
			const failure = nodeFailureOf(error);
			if (failure.code !== "resource_gone") {
				log.error("node stop failed; retried by the next stop or the sweep", {
					error: failure.message,
					id,
				});
				await this.setStatus(id, "stopping", {
					error: failure.message,
					errorCode: failure.code,
				});
				return;
			}
			// Removed outside Alchemy: there is nothing left to stop, and
			// nothing is recreated. The node stays, stopped, and says why.
			log.warn("node stop found its VM gone", { error: failure.message, id });
			gone = failure;
		}
		const stopped = await this.setStatus(id, "stopping", {
			agentConnectedAt: null,
			// The VM is off: its token is dead, start writes a new one.
			agentTokenHash: null,
			error: gone?.message ?? null,
			errorCode: gone?.code ?? null,
			status: "stopped",
			...(node.workload ? { "workload.state": "exited" } : {}),
		});
		this.options.disconnect(id);
		if (stopped) {
			log.info("node stopped", { id });
		} else {
			await this.teardown(id);
		}
	}

	/**
	 * Start the deallocated VM with a fresh agent token (written to the VM
	 * before it starts); `starting` -> `running`. A failure leaves it
	 * `stopped` with `errorCode` set (start can be asked again), and so does
	 * a refusal of the provider (its cost guard is stopped, or the VM is
	 * gone): nothing here retries, only a caller's next start does. A VM
	 * that started but whose name could not be pointed at it is deallocated
	 * again ({@link unstart}).
	 */
	async boot(id: string): Promise<void> {
		const node = await Node.findById(id).lean<NodeLean>().exec();
		if (node?.status !== "starting") {
			return;
		}
		if (this.options.startsPaused) {
			await this.setStatus(id, "starting", { status: "stopped" });
			log.info("starts paused: node left stopped", { id });
			return;
		}
		const token = generateAgentToken();
		if (
			!(await this.setStatus(id, "starting", {
				agentTokenHash: hashToken(token),
			}))
		) {
			return await this.teardown(id);
		}
		try {
			const { ipv4 } = await this.options.providers
				.of(node.provider)
				.start(this.cloud(node), { agentToken: token });
			await this.names.point(node, ipv4);
			const ready = await this.setStatus(
				id,
				"starting",
				runningSet(node, ipv4, new Date())
			);
			if (ready) {
				log.info("node started", { id, ipv4 });
			} else {
				await this.teardown(id);
			}
		} catch (error) {
			const failure = nodeFailureOf(error);
			log.error("node start failed", {
				code: failure.code,
				error: failure.message,
				id,
			});
			if (error instanceof NodeNameError) {
				return await this.unstart(id, failure);
			}
			const back = await this.setStatus(id, "starting", {
				agentTokenHash: null,
				error: failure.message,
				errorCode: failure.code,
				status: "stopped",
			});
			if (!back) {
				await this.teardown(id);
			}
		}
	}

	/**
	 * The VM started but its name could not be pointed at it: deallocate it
	 * again, so no node runs (and is billed) behind a name that may not lead
	 * to it. `starting` -> `stopping` -> `stopped`, the reason kept.
	 */
	private async unstart(id: string, failure: NodeFailure): Promise<void> {
		const moved = await this.setStatus(id, "starting", {
			error: failure.message,
			errorCode: failure.code,
			status: "stopping",
		});
		if (!moved) {
			return await this.teardown(id);
		}
		await this.deallocate(id, failure);
	}

	/**
	 * Delete the node's cloud resources and mark it released. Its DNS record
	 * goes first: the address is only given back to the cloud once no name
	 * of ours points at it (whoever gets the address next must not be able
	 * to answer, or get a certificate, for the node's name). While the
	 * record cannot be removed the address is kept, but the VM is stopped
	 * (best effort), so the wait is not billed as compute.
	 */
	async teardown(id: string): Promise<void> {
		const node = await Node.findById(id).lean<NodeLean>().exec();
		if (node?.status !== "releasing") {
			return;
		}
		this.options.disconnect(id);
		try {
			await this.forgetName(node);
			await this.options.providers.of(node.provider).delete(this.cloud(node));
		} catch (error) {
			const message = errorMessage(error).slice(0, ERROR_MAX_CHARS);
			log.error("node release failed; retried by the sweep", {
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
	 * Remove the node's DNS record. While it cannot be removed the address
	 * is kept, so stop the VM (best effort) before passing the error on.
	 */
	private async forgetName(node: NodeLean): Promise<void> {
		try {
			await this.names.forget(node);
		} catch (error) {
			await this.options.providers
				.of(node.provider)
				.stop(this.cloud(node))
				.catch(() => undefined);
			throw error;
		}
	}

	/** Run the step a node in `status` is waiting for. */
	private pickUp(id: string, status: NodeStatus): void {
		const step: Partial<Record<NodeStatus, () => Promise<void>>> = {
			provisioning: () => this.provision(id, "provisioning"),
			releasing: () => this.teardown(id),
			requested: () => this.provision(id, "requested"),
			starting: () => this.boot(id),
			stopping: () => this.deallocate(id),
		};
		const work = step[status];
		if (work) {
			this.background(id, work);
		}
	}

	/**
	 * At boot: create the nodes still `requested` (not while starts are
	 * paused), delete the ones left `releasing`, and run again the steps a
	 * stopped process left in flight for {@link STALE_OPERATION_MS} (every
	 * provider call is idempotent). Returns how many nodes it picked up.
	 */
	async resume(now = new Date()): Promise<number> {
		const stale = new Date(now.getTime() - STALE_OPERATION_MS);
		const nodes = await Node.find({
			$or: [
				{ status: { $in: ["requested", "releasing"] } },
				{ status: { $in: IN_FLIGHT }, updatedAt: { $lt: stale } },
			],
		})
			.select({ _id: 1, status: 1 })
			.lean<Pick<NodeLean, "_id" | "status">[]>()
			.exec();
		for (const node of nodes) {
			this.pickUp(node._id.toString(), node.status);
		}
		return nodes.length;
	}

	/**
	 * The periodic sweep: steps left in flight for {@link STALE_OPERATION_MS}
	 * (another process stopped, or a failed delete or stop) run again, and
	 * running nodes past the deadline fail: no agent connection since the
	 * VM came up (`agent_never_connected`), a workload generation not
	 * healthy since it was handed over (`workload_unhealthy`), or a healthy
	 * workload whose HTTPS name never answered (`https_unavailable`).
	 */
	async sweep(now = new Date()): Promise<number> {
		const stale = new Date(now.getTime() - STALE_OPERATION_MS);
		const left = await Node.find({
			status: { $in: IN_FLIGHT },
			updatedAt: { $lt: stale },
		})
			.select({ _id: 1, status: 1 })
			.lean<Pick<NodeLean, "_id" | "status">[]>()
			.exec();
		for (const node of left) {
			this.pickUp(node._id.toString(), node.status);
		}
		const { workloadDeadlineMs } = this.options;
		const cutoff = new Date(now.getTime() - workloadDeadlineMs);
		const minutes = Math.round(workloadDeadlineMs / 60_000);
		const fail = (
			filter: Record<string, unknown>,
			code: NodeErrorCode,
			error: string
		) =>
			Node.updateMany(
				{ status: "running", ...filter },
				{ $set: { error, errorCode: code, status: "failed" } }
			).exec();
		const silent = await fail(
			{ agentConnectedAt: null, runningSince: { $lt: cutoff } },
			"agent_never_connected",
			`The node's agent did not connect within ${minutes} minutes of the VM starting`
		);
		const unhealthy = await fail(
			{ "workload.healthyAt": null, "workload.since": { $lt: cutoff } },
			"workload_unhealthy",
			`The workload did not pass its health check within ${minutes} minutes`
		);
		// A healthy workload whose name never answered: no certificate, or DNS.
		const unnamed = this.options.https
			? await fail(
					{
						hostname: { $ne: null },
						"workload.healthyAt": { $ne: null },
						"workload.httpsReadyAt": null,
						"workload.since": { $lt: cutoff },
					},
					"https_unavailable",
					`The node's HTTPS name did not answer within ${minutes} minutes (certificate or DNS)`
				)
			: { modifiedCount: 0 };
		const failed =
			silent.modifiedCount + unhealthy.modifiedCount + unnamed.modifiedCount;
		if (failed > 0) {
			log.warn("nodes failed their deadline", { count: failed });
		}
		return left.length + failed;
	}
}
