import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type {
	AgentRequestMethod,
	Backup,
	Stats,
} from "@alchemy/shared/protocol";

import type { ConnectionMeta } from "./connection-meta";

/** v4 services the tunnel feeds (all optional). */
export interface AgentHookObservers {
	/** Backup events (F2: mirrored into backup records, offsite copies). */
	onBackup?: (serverId: string, backup: Backup) => Promise<void> | void;
	/** An agent was welcomed; `server` as stored (#88: deferred SFTP revokes). */
	onReady?: (serverId: string, server: GameServerDoc | null) => void;
	/** Agent -> control requests (`sftp.auth`, F9). */
	onRequest?: (
		serverId: string,
		method: AgentRequestMethod,
		params: unknown,
		meta: ConnectionMeta
	) => Promise<unknown>;
	/** Per-minute metrics aggregation (F11). */
	onStats?: (serverId: string, stats: Stats) => void;
}
