import { toObjectId } from "@alchemy/db/ids";
import { Node, type NodeLean } from "@alchemy/db/models/node.model";
import {
	type NodeAgentStatus,
	NodeAgentToControlSchema,
	type NodeErrorCode,
} from "@alchemy/shared/nodes";
import { HEARTBEAT_INTERVAL_MS } from "@alchemy/shared/protocol";

import type { NodeHttpsConfig } from "../config-node-https";
import { createLogger, errorMessage } from "../lib/logger";
import { CONNECTABLE, type NodeAgentAuth } from "./node-agent";
import { withHttps } from "./node-https";
import type { WorkloadSealer } from "./node-workload";

const log = createLogger("nodes.agent");

/** `agentLastSeenAt` is written at most this often per node (heartbeats are frequent). */
export const LAST_SEEN_WRITE_MS = 15_000;
/** Failures a healthy report of the current generation clears (the workload recovered). */
const RECOVERABLE: readonly NodeErrorCode[] = [
	"image_pull_failed",
	"workload_unhealthy",
	"https_unavailable",
];

export interface NodeSocket {
	close: (code: number, reason: string) => void;
	send: (data: string) => void;
}

export interface NodeAgentHubOptions {
	/** HTTPS names of nodes (`NODE_HTTPS_*`): the front each named node's agent runs; null: none. */
	https: NodeHttpsConfig | null;
	/** Ping interval (the agent drops a silent tunnel); tests shorten it. */
	intervalMs?: number;
	now?: () => Date;
	sealer: WorkloadSealer;
}

/** The socket handlers of one node agent's tunnel. */
export interface NodeAgentHandlers {
	onClose: () => void;
	onMessage: (text: string) => void;
	onOpen: (socket: NodeSocket) => void;
}

/**
 * The control plane's side of the node agent tunnels: which node agents
 * are connected to this process, what each is told (its workload, after
 * every connect, hello and PATCH, with the env opened only for that
 * frame, and with the HTTPS front of a named node, ./node-https.ts) and
 * what each reports (heartbeats into `agentLastSeenAt`, the workload's
 * state, usage and caps, and when its HTTPS name first answered). An agent that reports an older
 * generation gets its workload again, so a PATCH served by another API
 * process still reaches it within one report interval.
 */
export class NodeAgentHub {
	private readonly options: NodeAgentHubOptions;
	private readonly sockets = new Map<string, NodeSocket>();
	private readonly lastSeenWrites = new Map<string, number>();
	/** Frames received and not yet applied (each is applied in the background). */
	private readonly inFlight = new Set<Promise<void>>();

	constructor(options: NodeAgentHubOptions) {
		this.options = options;
	}

	/** Resolves once every frame received so far has been applied. */
	async settled(): Promise<void> {
		while (this.inFlight.size > 0) {
			await Promise.allSettled([...this.inFlight]);
		}
	}

	private now(): Date {
		return this.options.now?.() ?? new Date();
	}

	/** Whether the node's agent is connected to this process. */
	connected(id: string): boolean {
		return this.sockets.has(id);
	}

	/** Close the node's agent tunnel, if it is here (the VM stopped or is going away). */
	disconnect(id: string): void {
		const socket = this.sockets.get(id);
		this.sockets.delete(id);
		this.lastSeenWrites.delete(id);
		try {
			socket?.close(4002, "node stopped");
		} catch {
			// Already closed.
		}
	}

	/** Send the node's current workload to its agent, if it is connected here. */
	async push(id: string): Promise<void> {
		const socket = this.sockets.get(id);
		if (!socket) {
			return;
		}
		const node = await Node.findOne({
			_id: toObjectId(id),
			status: { $in: CONNECTABLE },
		})
			.lean<NodeLean>()
			.exec();
		if (!node) {
			return;
		}
		let workload: ReturnType<WorkloadSealer["forAgent"]>;
		try {
			workload = withHttps(
				this.options.sealer.forAgent(node),
				node,
				this.options.https
			);
		} catch (error) {
			log.error("node workload not sent", { error: errorMessage(error), id });
			return;
		}
		try {
			socket.send(JSON.stringify({ type: "node.workload", workload }));
		} catch {
			this.sockets.delete(id);
		}
	}

	/** The handlers of an authenticated node agent's tunnel. */
	handlers(auth: NodeAgentAuth): NodeAgentHandlers {
		const id = auth.nodeId;
		const intervalMs = this.options.intervalMs ?? HEARTBEAT_INTERVAL_MS;
		let timer: ReturnType<typeof setInterval> | null = null;
		let current: NodeSocket | null = null;
		const stop = () => {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
			if (current && this.sockets.get(id) === current) {
				this.sockets.delete(id);
			}
		};
		return {
			onClose: stop,
			onMessage: (text) => {
				const handled: Promise<void> = this.receive(id, text)
					.catch((error: unknown) =>
						log.warn("node agent frame not handled", {
							error: errorMessage(error),
							id,
						})
					)
					.finally(() => {
						this.inFlight.delete(handled);
					});
				this.inFlight.add(handled);
			},
			onOpen: (socket) => {
				const previous = this.sockets.get(id);
				if (previous && previous !== socket) {
					try {
						previous.close(4003, "replaced by a newer connection");
					} catch {
						// Already closed.
					}
				}
				current = socket;
				this.sockets.set(id, socket);
				this.connect(id).catch((error: unknown) =>
					log.warn("node agent connect not recorded", {
						error: errorMessage(error),
						id,
					})
				);
				log.info("node agent connected", { id });
				const ping = () => {
					try {
						socket.send(JSON.stringify({ ts: Date.now(), type: "ping" }));
					} catch {
						stop();
					}
				};
				ping();
				timer = setInterval(ping, intervalMs);
			},
		};
	}

	/** Record the connect (first since the VM came up) and send the workload. */
	private async connect(id: string): Promise<void> {
		const now = this.now();
		this.lastSeenWrites.set(id, now.getTime());
		await Node.updateOne(
			{ _id: toObjectId(id), status: { $in: CONNECTABLE } },
			{ $set: { agentLastSeenAt: now } }
		).exec();
		await Node.updateOne(
			{
				_id: toObjectId(id),
				agentConnectedAt: null,
				status: { $in: CONNECTABLE },
			},
			{ $set: { agentConnectedAt: now } }
		).exec();
		await this.push(id);
	}

	/** Every valid frame is a heartbeat; written at most every {@link LAST_SEEN_WRITE_MS}. */
	private async heartbeat(id: string): Promise<void> {
		const now = this.now();
		const last = this.lastSeenWrites.get(id) ?? 0;
		if (now.getTime() - last < LAST_SEEN_WRITE_MS) {
			return;
		}
		this.lastSeenWrites.set(id, now.getTime());
		await Node.updateOne(
			{ _id: toObjectId(id), status: { $in: CONNECTABLE } },
			{ $set: { agentLastSeenAt: now } }
		).exec();
	}

	private async receive(id: string, text: string): Promise<void> {
		let raw: unknown;
		try {
			raw = JSON.parse(text);
		} catch {
			return;
		}
		const parsed = NodeAgentToControlSchema.safeParse(raw);
		if (!parsed.success) {
			return;
		}
		const frame = parsed.data;
		if (frame.type === "node.status") {
			await this.report(id, frame);
			return;
		}
		await this.heartbeat(id);
		if (frame.type === "node.hello") {
			await this.push(id);
		}
	}

	/** Apply a `node.status` report (see the class comment). */
	private async report(id: string, status: NodeAgentStatus): Promise<void> {
		const node = await Node.findOne({
			_id: toObjectId(id),
			status: { $in: CONNECTABLE },
		})
			.lean<NodeLean>()
			.exec();
		if (!node) {
			return;
		}
		const now = this.now();
		this.lastSeenWrites.set(id, now.getTime());
		const set: Record<string, unknown> = {
			agentLastSeenAt: now,
			limitHit: status.limitHit,
			usage: status.usage,
		};
		const { workload } = node;
		if (workload && status.generation < workload.generation) {
			await this.push(id);
		}
		if (workload && status.generation === workload.generation) {
			set["workload.state"] = status.state;
			set["workload.restarts"] = status.restarts;
			if (status.healthyAt !== null && !workload.healthyAt) {
				set["workload.healthyAt"] = new Date(status.healthyAt);
			}
			if (status.httpsReadyAt !== null && !workload.httpsReadyAt) {
				set["workload.httpsReadyAt"] = new Date(status.httpsReadyAt);
			}
			if (status.failure && node.status === "running") {
				set.status = "failed";
				set.errorCode = status.failure.code;
				set.error = this.options.sealer.scrub(workload, status.failure.message);
			} else if (
				node.status === "failed" &&
				// A node that never ran (its create failed) does not recover.
				node.readyAt !== null &&
				node.errorCode !== null &&
				RECOVERABLE.includes(node.errorCode) &&
				!status.failure &&
				status.state === "running" &&
				status.healthyAt !== null &&
				(node.errorCode !== "https_unavailable" || status.httpsReadyAt !== null)
			) {
				set.status = "running";
				set.error = null;
				set.errorCode = null;
			}
		}
		await Node.updateOne(
			{ _id: node._id, status: node.status },
			{ $set: set }
		).exec();
	}
}
