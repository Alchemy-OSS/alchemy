import type { Backup } from "@alchemy/shared/protocol";

import type { TunnelHub } from "../tunnel/hub";
import { RpcError } from "../tunnel/rpc";

/** The agent's list, or null while it cannot answer (offline, too slow). */
export async function listedBackups(
	deps: { hub: Pick<TunnelHub, "call" | "isConnected"> },
	serverId: string
): Promise<Backup[] | null> {
	if (!deps.hub.isConnected(serverId)) {
		return null;
	}
	try {
		const { backups } = await deps.hub.call(serverId, "backup.list", {});
		return backups;
	} catch (error) {
		if (error instanceof RpcError) {
			return null;
		}
		throw error;
	}
}
