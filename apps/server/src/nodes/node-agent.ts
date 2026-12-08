import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { Node, type NodeLean } from "@alchemy/db/models/node.model";
import { HEARTBEAT_INTERVAL_MS } from "@alchemy/shared/protocol";

import { createLogger, errorMessage } from "../lib/logger";
import { matchTokenHash } from "../lib/tokens";

const log = createLogger("nodes.agent");

const BEARER = /^Bearer\s+(.+)$/i;

/**
 * The agent of a Ryu node dials the same tunnel path as a game server's
 * agent (`x-server-id` is the node id, the bearer its token). Its tunnel
 * only proves the node is up: the control plane records when it connected
 * (`agentConnectedAt`, what the caller waits for), keeps it alive with
 * pings and sends it nothing else. No game hooks, no commands.
 */

/** Statuses whose agent may connect (a released or failed node's token is dead). */
const CONNECTABLE = ["provisioning", "running"] as const;

export interface NodeAgentAuth {
	nodeId: string;
}

/** Authenticate a node agent's upgrade request; null when it is not one. */
export async function authenticateNodeAgent(
	headers: Headers
): Promise<NodeAgentAuth | null> {
	const token = BEARER.exec(headers.get("authorization") ?? "")?.[1]?.trim();
	const nodeId = headers.get("x-server-id")?.trim();
	if (!(token && nodeId && isObjectIdString(nodeId))) {
		return null;
	}
	const node = await Node.findOne({
		_id: toObjectId(nodeId),
		status: { $in: CONNECTABLE },
	})
		.select({ agentTokenHash: 1 })
		.lean<Pick<NodeLean, "agentTokenHash">>()
		.exec();
	if (!node || matchTokenHash(token, [node.agentTokenHash]) < 0) {
		return null;
	}
	return { nodeId };
}

/** Record that the node's agent connected now. */
export async function recordNodeAgentConnect(
	nodeId: string,
	now = new Date()
): Promise<void> {
	await Node.updateOne(
		{ _id: toObjectId(nodeId), status: { $in: CONNECTABLE } },
		{ $set: { agentConnectedAt: now } }
	).exec();
}

interface NodeSocket {
	send: (data: string) => void;
}

/**
 * The socket handlers of a node agent's tunnel: record the connect, ping
 * at the heartbeat interval (the agent drops a silent tunnel), ignore
 * whatever the agent sends.
 */
export function nodeAgentSocket(
	auth: NodeAgentAuth,
	intervalMs = HEARTBEAT_INTERVAL_MS
) {
	let timer: ReturnType<typeof setInterval> | null = null;
	const stop = () => {
		if (timer) {
			clearInterval(timer);
			timer = null;
		}
	};
	return {
		onClose: stop,
		onError: stop,
		onOpen(socket: NodeSocket) {
			recordNodeAgentConnect(auth.nodeId).catch((error: unknown) =>
				log.warn("node agent connect not recorded", {
					error: errorMessage(error),
					nodeId: auth.nodeId,
				})
			);
			log.info("node agent connected", { nodeId: auth.nodeId });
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
