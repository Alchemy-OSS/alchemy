import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { Node, type NodeLean } from "@alchemy/db/models/node.model";
import type { NodeStatus } from "@alchemy/shared/nodes";

import { matchTokenHash } from "../lib/tokens";

const BEARER = /^Bearer\s+(.+)$/i;

/**
 * The agent of a Ryu node dials the same tunnel path as a game server's
 * agent (`x-server-id` is the node id, the bearer its token) and then
 * speaks the node agent protocol (`@alchemy/shared/nodes`, served by
 * ./node-agent-hub.ts): no game hooks, no commands, only its workload.
 */

/**
 * Statuses whose agent may connect: the VM is up or coming up. A failed
 * node with a VM keeps its agent (it reports a fixed workload); a stopped
 * or released node has no token (it is cleared), so nothing connects.
 */
export const CONNECTABLE: readonly NodeStatus[] = [
	"provisioning",
	"starting",
	"running",
	"failed",
];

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
