import type { AgentFeature } from "@alchemy/shared/agent-features";

import type { BackupsBlock } from "../lib/adopted-backups";

/** What the hub knows about one agent connection besides its socket. */
export interface ConnectionMeta {
	/** Adopted server whose backups are refused, and why (`helloUpdate`). */
	backupsBlock?: BackupsBlock | null;
	/** Capabilities from `hello.features` (unknown dropped); empty before the hello and for pre-v2 agents. */
	features?: AgentFeature[];
	/** Remote address of the tunnel (trusted X-Forwarded-For only from loopback). */
	remoteIp?: string | null;
	/** Complimentary server (`helloUpdate`): starts are never paused for it. */
	startsExempt?: boolean;
	/** True when the agent authenticated with the freshly rotated (pending) token. */
	usedNextToken: boolean;
}
